import type { ProtocolAccess, SdkSession } from "@micafox/hub-core";

import { shouldBump } from "./bump.js";
import { createBumping } from "./bumping.js";
import type { Bumping } from "./bumping.js";
import { checkStatus } from "./check.js";
import type { CheckedStatus, CheckFailure } from "./check.js";
import { deriveState } from "../breakpoints/index.js";
import type { BreakpointRow } from "../breakpoints/index.js";
import type { BreakpointCache } from "../cache/index.js";
import { matchesTarget } from "../delivery/index.js";
import type { StatusFlush, StatusStore } from "../statuses/index.js";

/** Why a status was dropped; `unknown-breakpoint` covers deleted ones, those of another environment and those that do not aim at the instance. */
export type DropReason = CheckFailure | "unknown-breakpoint" | "unknown-generation";

/** What the intake needs from the hub. */
export type IntakeAccess = Pick<ProtocolAccess, "forOrg" | "publish" | "sdk" | "now" | "warnCollapsed">;

/** The statuses taken in from the SDKs: docs/architecture/hub/debugger.md#setting-a-breakpoint. */
export interface Intake {
  /** Checks a `breakpointStatus` of the session's instance and keeps it; a bad one is dropped and counted. Never throws. */
  onStatus: (session: SdkSession, message: unknown) => void;
  /** The statuses dropped since the hub started, by reason. */
  drops: () => Readonly<Record<DropReason, number>>;
  /** Settles once the generation bumps in flight have finished. */
  idle: () => Promise<void>;
}

/** What the intake works with. */
export interface IntakeParts {
  access: IntakeAccess;
  cache: BreakpointCache;
  store: StatusStore;
  flush: StatusFlush;
}

// A status that passed the checks, with the breakpoint it is about and the instance that sent it
interface Kept {
  session: SdkSession;
  row: BreakpointRow;
  checked: CheckedStatus;
}

const newDrops = (): Record<DropReason, number> => ({
  invalid: 0,
  "malformed-id": 0,
  "unknown-breakpoint": 0,
  "unknown-generation": 0,
});

// Keeps the status the cache's breakpoint knows, and starts the bump an `expired` one asks for
const keep = (parts: IntakeParts & { bumping: Bumping }, status: Kept): void => {
  const { access, store, flush, bumping } = parts;
  const { session, row, checked } = status;
  const nowMs = access.now();
  const isKept = store.record({
    orgId: session.orgId,
    environmentId: session.environmentId,
    breakpointId: row.id,
    instanceId: session.instanceId,
    status: checked.status,
    message: checked.message,
    generation: checked.generation,
    updatedAtMs: nowMs,
  });
  if (!isKept) {
    return;
  }
  flush.changed();
  const input = {
    status: checked.status,
    statusGeneration: checked.generation,
    breakpoint: row,
    nowMs,
    lastBumpMs: bumping.lastBumpMs(row.id),
  };
  if (deriveState(row, nowMs) === "active" && shouldBump(input)) {
    bumping.start(session, row, nowMs);
  }
};

/** Creates the intake over the cache and the status store. */
export const createIntake = (parts: IntakeParts): Intake => {
  const { access, cache, store } = parts;
  const bumping = createBumping(access);
  const drops = newDrops();
  cache.onRemoved((environmentId, breakpointId) => {
    bumping.forget(breakpointId);
    store.removeBreakpoint(environmentId, breakpointId);
  });

  const drop = (reason: DropReason, session: SdkSession): void => {
    drops[reason] += 1;
    access.warnCollapsed(
      `debugger.status-dropped:${reason}`,
      { reason, environmentId: session.environmentId, dropped: drops[reason] },
      "debugger.status-dropped",
    );
  };

  return {
    onStatus: (session, message) => {
      const checked = checkStatus(message);
      if ("failure" in checked) {
        drop(checked.failure, session);
        return;
      }
      const row = cache.find(session.environmentId, checked.breakpointId);
      // A breakpoint that does not aim at the instance was never sent to it, so it is unknown to it
      if (row === undefined || !matchesTarget(row, session)) {
        drop("unknown-breakpoint", session);
      } else if (checked.generation > row.generation) {
        drop("unknown-generation", session);
      } else {
        keep({ ...parts, bumping }, { session, row, checked });
      }
    },
    drops: () => ({ ...drops }),
    idle: bumping.idle,
  };
};
