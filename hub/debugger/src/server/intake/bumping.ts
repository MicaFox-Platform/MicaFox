import type { ProtocolAccess, SdkSession } from "@micafox/hub-core";

import { BUMP_EVERY_MS, EXPIRED_MIN_LEFT_MS } from "./bump.js";
import { bumpGeneration } from "../breakpoints/index.js";
import type { BreakpointRow } from "../breakpoints/index.js";

/** What placing a breakpoint anew needs from the hub. */
export type BumpingAccess = Pick<ProtocolAccess, "forOrg" | "publish" | "sdk" | "warnCollapsed">;

/** The generation bumps the intake starts, one at a time per breakpoint. */
export interface Bumping {
  /** Starts the bump of the breakpoint at `nowMs` without waiting for it; it never rejects. */
  start: (session: SdkSession, row: BreakpointRow, nowMs: number) => void;
  /** When the breakpoint's generation was last bumped by `start`, `undefined` if it never was. */
  lastBumpMs: (breakpointId: string) => number | undefined;
  forget: (breakpointId: string) => void;
  /** Settles once the bumps in flight have finished. */
  idle: () => Promise<void>;
}

// A bump older than the interval no longer holds one back: forgetting it bounds the map by the recent bumps
const forgetOldBumps = (lastBumps: Map<string, number>, nowMs: number): void => {
  for (const [breakpointId, atMs] of lastBumps) {
    if (nowMs - atMs >= BUMP_EVERY_MS) {
      lastBumps.delete(breakpointId);
    }
  }
};

/**
 * Places a breakpoint anew when the SDK expired a generation the hub still had time for: grows its generation, tells
 * the screens and resends the state. docs/architecture/hub/debugger.md#changing-a-breakpoint
 */
export const createBumping = (access: BumpingAccess): Bumping => {
  const lastBumps = new Map<string, number>();
  const inFlight = new Set<Promise<void>>();

  const bump = async (session: SdkSession, row: BreakpointRow, nowMs: number): Promise<void> => {
    const { orgId, environmentId } = session;
    try {
      const updated = await access.forOrg(
        orgId,
        async (trx) =>
          await bumpGeneration(trx, {
            breakpointId: row.id,
            generation: row.generation,
            nowMs,
            minLeftMs: EXPIRED_MIN_LEFT_MS,
          }),
      );
      if (updated !== undefined) {
        access.publish({
          type: "debugger.breakpoint.changed",
          orgId,
          environmentId,
          data: { breakpointId: row.id, environmentId },
        });
        await access.sdk.resend(environmentId, "debugger");
      }
    } catch (error) {
      access.warnCollapsed("debugger.bump-failed", { err: error, environmentId }, "debugger.bump-failed");
    }
  };

  return {
    start: (session, row, nowMs) => {
      forgetOldBumps(lastBumps, nowMs);
      lastBumps.set(row.id, nowMs);
      const work = bump(session, row, nowMs).finally(() => {
        inFlight.delete(work);
      });
      inFlight.add(work);
    },
    lastBumpMs: (breakpointId) => lastBumps.get(breakpointId),
    forget: (breakpointId) => {
      lastBumps.delete(breakpointId);
    },
    idle: async () => {
      while (inFlight.size > 0) {
        await Promise.all([...inFlight]);
      }
    },
  };
};
