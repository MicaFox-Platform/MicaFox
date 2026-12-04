import type { HubEvent, ProtocolAccess } from "@micafox/hub-core";

import { chainWork, createSlot, dropExpired, loadSlot, reloadBreakpoint, settleSlot } from "./slot.js";
import type { Slot } from "./slot.js";
import type { BreakpointRow } from "../breakpoints/index.js";

/** What the cache needs from the hub: the database, the clock, the events of the feature and the log. */
export type CacheAccess = Pick<ProtocolAccess, "forOrg" | "now" | "subscribe" | "warnCollapsed">;

/** The breakpoints of the environments that have a session on this replica: docs/architecture/hub/debugger.md#setting-a-breakpoint. */
export interface BreakpointCache {
  /**
   * Loads the environment's breakpoints on its first call, and settles once the changes announced so far are in; a
   * load that fails rejects, and the next call loads again.
   */
  ready: (scope: { orgId: string; environmentId: string }) => Promise<void>;
  /** The environment's cached breakpoints, in no order; none until `ready` settled for it. */
  breakpointsOf: (environmentId: string) => readonly BreakpointRow[];
  find: (environmentId: string, breakpointId: string) => BreakpointRow | undefined;
  /** Calls `listener` for a breakpoint the cache let go: deleted, or out of time for more than 24 h. */
  onRemoved: (listener: RemovedListener) => void;
  /** Stops listening to events. */
  stop: () => void;
}

const CHANGED = "debugger.breakpoint.changed";
const FAILED = "debugger.cache-failed";

// The cached environment and the breakpoint an event of the same organization announces a change of
const changedIn = (
  slots: ReadonlyMap<string, Slot>,
  event: HubEvent,
): { slot: Slot; breakpointId: string } | undefined => {
  const slot = event.environmentId === undefined ? undefined : slots.get(event.environmentId);
  const { breakpointId } = event.data;
  return event.type === CHANGED && slot?.orgId === event.orgId && typeof breakpointId === "string"
    ? { slot, breakpointId }
    : undefined;
};

type RemovedListener = (environmentId: string, breakpointId: string) => void;

const notify = (listeners: readonly RemovedListener[], slot: Slot, breakpointIds: readonly string[]): void => {
  for (const breakpointId of breakpointIds) {
    for (const listener of listeners) {
      listener(slot.environmentId, breakpointId);
    }
  }
};

// A load that fails drops the slot, so the next `ready` loads the environment afresh
const loadInto = (access: CacheAccess, slots: Map<string, Slot>, slot: Slot): void => {
  chainWork(
    slot,
    async () => {
      await loadSlot(access, slot);
    },
    (error) => {
      slots.delete(slot.environmentId);
      access.warnCollapsed(FAILED, { err: error, environmentId: slot.environmentId }, FAILED);
    },
  );
};

// Reads a changed breakpoint again and answers the ids the slot lost. A change that cannot be read keeps the rows
// serving the sessions, and has the next `ready` load them all again
const refreshSlot = async (access: CacheAccess, slot: Slot, breakpointId: string): Promise<string[]> => {
  try {
    return (await reloadBreakpoint(access, slot, breakpointId)) ? [breakpointId] : [];
  } catch (error) {
    slot.isStale = true;
    access.warnCollapsed(FAILED, { err: error, environmentId: slot.environmentId }, FAILED);
    return [];
  }
};

/**
 * Keeps an environment's breakpoints in memory from its first session on. It follows `debugger.breakpoint.changed`
 * of every replica by reading the changed breakpoint again, and lets go of those that ran out more than 24 h ago. It
 * holds the environments that had a session since the hub started: a few hundred bytes a breakpoint.
 */
export const createBreakpointCache = (access: CacheAccess): BreakpointCache => {
  const slots = new Map<string, Slot>();
  const removedListeners: RemovedListener[] = [];
  const removed = (slot: Slot, breakpointIds: readonly string[]): void => {
    notify(removedListeners, slot, breakpointIds);
  };

  const unsubscribe = access.subscribe((event) => {
    const changed = changedIn(slots, event);
    if (changed !== undefined) {
      chainWork(
        changed.slot,
        async () => {
          removed(changed.slot, await refreshSlot(access, changed.slot, changed.breakpointId));
        },
        () => undefined,
      );
    }
  });

  return {
    ready: async (scope) => {
      let slot = slots.get(scope.environmentId);
      if (slot === undefined || slot.isStale) {
        slot ??= createSlot(scope);
        slots.set(scope.environmentId, slot);
        loadInto(access, slots, slot);
      }
      await settleSlot(slot);
      removed(slot, dropExpired(slot, access.now()));
    },
    breakpointsOf: (environmentId) => [...(slots.get(environmentId)?.rows.values() ?? [])],
    find: (environmentId, breakpointId) => slots.get(environmentId)?.rows.get(breakpointId),
    onRemoved: (listener) => {
      removedListeners.push(listener);
    },
    stop: unsubscribe,
  };
};
