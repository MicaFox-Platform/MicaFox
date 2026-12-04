import { answerFromStored, answerOf } from "./answer.js";
import type { Answer, Placement, SavedStatus } from "./answer.js";
import type { StatusReply } from "../../schema/index.js";

/** What the statuses of a breakpoint are made of. */
export interface StatusRowsInput {
  breakpoint: Placement;
  /** The saved status of each instance that answered, by instance. */
  saved: ReadonlyMap<string, SavedStatus>;
  /** The instances online on this replica, each with whether the breakpoint targets it and it runs the debugger. */
  online: ReadonlyMap<string, boolean>;
  sentAt: (instanceId: string) => number | undefined;
  nowMs: number;
}

const answerFor = (input: StatusRowsInput, instanceId: string): Answer | undefined => {
  const stored = input.saved.get(instanceId);
  if (input.online.get(instanceId) === true) {
    return answerOf({ breakpoint: input.breakpoint, stored, sentAtMs: input.sentAt(instanceId), nowMs: input.nowMs });
  }
  return stored === undefined ? undefined : answerFromStored(stored, input.breakpoint);
};

/**
 * One row per instance that answered, and per online instance the breakpoint targets that has not answered the
 * current generation 10 s after its list was sent; by instance. Online targeted instances still within the 10 s
 * and without a status have no row yet.
 */
export const statusRows = (input: StatusRowsInput): StatusReply[] => {
  const instanceIds = new Set(input.saved.keys());
  for (const [instanceId, isTargeted] of input.online) {
    if (isTargeted) {
      instanceIds.add(instanceId);
    }
  }
  const rows: StatusReply[] = [];
  for (const instanceId of [...instanceIds].sort()) {
    const answer = answerFor(input, instanceId);
    if (answer !== undefined) {
      rows.push({
        instanceId,
        online: input.online.has(instanceId),
        status: answer.status,
        ...(answer.message === undefined ? {} : { message: answer.message }),
        current: answer.current,
        updatedAt: new Date(answer.atMs).toISOString(),
      });
    }
  }
  return rows;
};
