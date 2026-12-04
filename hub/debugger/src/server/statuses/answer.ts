import type { StoredStatus } from "./store.js";
import { KNOWN_STATUSES } from "../../schema/index.js";
import type { StatusName } from "../../schema/index.js";

/** How long after the hub sent an instance its list the instance may take to answer a breakpoint. */
export const NO_ANSWER_AFTER_MS = 10_000;

/** What a status keeps, whether it is in memory or in the table. */
export type SavedStatus = Pick<StoredStatus, "status" | "message" | "generation" | "updatedAtMs">;

/** The generations that tell whether a status is about the breakpoint as it is placed now. */
export interface Placement {
  generation: number;
  placedGeneration: number;
}

/** What one instance's status of a breakpoint comes to. */
export interface Answer {
  status: StatusName;
  message: string | undefined;
  /** `false` when it is about an earlier placement of the breakpoint. */
  current: boolean;
  atMs: number;
}

const isKnown = (status: string): status is (typeof KNOWN_STATUSES)[number] =>
  (KNOWN_STATUSES as readonly string[]).includes(status);

/** `status` when the hub knows it, else `unknown`. */
export const nameOf = (status: string): StatusName => (isKnown(status) ? status : "unknown");

/** What a stored status shows as, and whether it is about the breakpoint's current placement. */
export const answerFromStored = (stored: SavedStatus, breakpoint: Placement): Answer => ({
  status: nameOf(stored.status),
  message: stored.message,
  current: stored.generation >= breakpoint.placedGeneration,
  atMs: stored.updatedAtMs,
});

/**
 * What an online instance that the breakpoint targets has made of it: its status for the current generation, else
 * `noAnswer` once 10 s have passed since its list was sent, else its status for an earlier generation. `undefined`
 * while it has none and may still answer.
 */
export const answerOf = (input: {
  breakpoint: Placement;
  stored: SavedStatus | undefined;
  sentAtMs: number | undefined;
  nowMs: number;
}): Answer | undefined => {
  const { breakpoint, stored, sentAtMs, nowMs } = input;
  if (stored?.generation === breakpoint.generation) {
    return answerFromStored(stored, breakpoint);
  }
  if (sentAtMs !== undefined && nowMs - sentAtMs >= NO_ANSWER_AFTER_MS) {
    return { status: "noAnswer", message: undefined, current: true, atMs: sentAtMs };
  }
  return stored === undefined ? undefined : answerFromStored(stored, breakpoint);
};
