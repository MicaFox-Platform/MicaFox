import type { ProtocolAccess, ProtocolDefinition, SdkSession } from "@micafox/hub-core";

import type { BreakpointRow } from "./breakpoints/index.js";
import { createBreakpointCache } from "./cache/index.js";
import { matchesTarget, toBreakpointsMessage } from "./delivery/index.js";
import { createIntake } from "./intake/index.js";
import { answerOf, createStatusFlush, createStatusStore, statusRows, summarize } from "./statuses/index.js";
import type { SavedStatus } from "./statuses/index.js";
import type { InstanceCounts, StatusReply } from "../schema/index.js";

/** The SDK module the debugger serves. */
const MODULE = "debugger";

/** Statuses are written, and `debugger.statuses.changed` published, at most this often. */
const STATUS_FLUSH_MS = 1000;

/** What the debugger's routes read of the running module: what the SDKs reported, and who is online. */
export interface DebuggerRuntime {
  /** The `instances` of each breakpoint, in the order of `rows`: the online instances that run the debugger and match. */
  summarize: (rows: readonly BreakpointRow[], nowMs: number) => InstanceCounts[];
  /** The statuses of a breakpoint, `saved` being what its table holds; memory is newer, so it wins. */
  statusesOf: (row: BreakpointRow, saved: ReadonlyMap<string, SavedStatus>, nowMs: number) => StatusReply[];
}

/** Whether `value` is what the module offers its routes: the hub hands over `unknown`. */
export const isDebuggerRuntime = (value: unknown): value is DebuggerRuntime =>
  typeof value === "object" &&
  value !== null &&
  "summarize" in value &&
  typeof value.summarize === "function" &&
  "statusesOf" in value &&
  typeof value.statusesOf === "function";

const createRuntime = (parts: {
  access: ProtocolAccess;
  store: ReturnType<typeof createStatusStore>;
}): DebuggerRuntime => {
  const { access, store } = parts;
  // The online instances of an environment that run the debugger, by instance, with whether the breakpoint targets them
  const onlineFor = (row: BreakpointRow): Map<string, boolean> =>
    new Map(
      access.instances
        .online(row.environmentId)
        .map((instance) => [instance.instanceId, instance.modules.includes(MODULE) && matchesTarget(row, instance)]),
    );
  return {
    summarize: (rows, nowMs) =>
      rows.map((row) => {
        const online = onlineFor(row);
        const answers = [...online]
          .filter(([, isTargeted]) => isTargeted)
          .map(([instanceId]) =>
            answerOf({
              breakpoint: row,
              stored: store.get(row.environmentId, row.id, instanceId),
              sentAtMs: store.sentAt(row.environmentId, instanceId),
              nowMs,
            }),
          );
        return summarize(answers);
      }),
    statusesOf: (row, saved, nowMs) =>
      statusRows({
        breakpoint: row,
        saved: new Map([...saved, ...store.ofBreakpoint(row.environmentId, row.id)]),
        online: onlineFor(row),
        sentAt: (instanceId) => store.sentAt(row.environmentId, instanceId),
        nowMs,
      }),
  };
};

/** Offline instances are forgotten at most this often per environment. */
const PRUNE_EVERY_MS = 60_000;

// Forgets the offline instances of an environment, never the one being sent its list. A resend asks for the state of
// every session of the environment, so pruning each time would cost O(breakpoints × instances²): once a minute is
// enough to bound memory by what is online
const createPruning = (
  access: Pick<ProtocolAccess, "instances">,
  store: ReturnType<typeof createStatusStore>,
): ((session: SdkSession, nowMs: number) => void) => {
  const lastPrunes = new Map<string, number>();
  return (session, nowMs) => {
    const last = lastPrunes.get(session.environmentId);
    if (last !== undefined && nowMs - last < PRUNE_EVERY_MS) {
      return;
    }
    lastPrunes.set(session.environmentId, nowMs);
    const onlineIds = new Set(access.instances.online(session.environmentId).map((instance) => instance.instanceId));
    onlineIds.add(session.instanceId);
    store.forgetOffline(session.environmentId, onlineIds);
  };
};

/**
 * The debugger's SDK module: it sends each instance the breakpoints that target it, takes in their statuses and
 * hands its routes what it knows of them. docs/architecture/hub/debugger.md#setting-a-breakpoint
 */
export const debuggerProtocol: ProtocolDefinition = {
  module: MODULE,
  create: (access) => {
    const cache = createBreakpointCache(access);
    const store = createStatusStore();
    const flush = createStatusFlush({ store, access, log: access.log, intervalMs: STATUS_FLUSH_MS });
    const intake = createIntake({ access, cache, store, flush });
    const prune = createPruning(access, store);
    return {
      state: async (session) => {
        await cache.ready(session);
        const nowMs = access.now();
        prune(session, nowMs);
        store.markSent(session.environmentId, session.instanceId, nowMs);
        return [toBreakpointsMessage(cache.breakpointsOf(session.environmentId), session, nowMs)];
      },
      onMessage: async (session, message) => {
        if (message.type === "breakpointStatus") {
          intake.onStatus(session, message);
        }
        await Promise.resolve();
      },
      stop: async () => {
        await intake.idle();
        flush.stop();
        cache.stop();
      },
      api: createRuntime({ access, store }),
    };
  },
};
