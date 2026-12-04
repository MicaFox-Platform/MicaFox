import type { Answer } from "./answer.js";
import type { InstanceCounts } from "../../schema/index.js";

/** How many instances are in each status: the `instances` of a breakpoint. */
export const summarize = (answers: Iterable<Answer | undefined>): InstanceCounts => {
  const counts: InstanceCounts = {
    active: 0,
    error: 0,
    pending: 0,
    rateLimited: 0,
    expired: 0,
    unknown: 0,
    noAnswer: 0,
  };
  for (const answer of answers) {
    if (answer !== undefined) {
      counts[answer.status] += 1;
    }
  }
  return counts;
};
