import type { QueuedRow } from "./queue.js";

/** A row Postgres refused, and the error that says why. */
export interface Rejection {
  entry: QueuedRow;
  error: unknown;
}

/** What became of a flush's rows. */
export interface Settled {
  written: QueuedRow[];
  rejected: Rejection[];
  /** Rows that were neither written nor rejected, because a failure that is not the rows' own stopped the flush. */
  pending: QueuedRow[];
  /** That failure: the database is down, or the statement is wrong, and a retry may help. */
  failure: unknown;
}

const NO_FAILURE = Symbol("no failure");

// 21000: two upserts of one statement hit the same row, which the queue cannot always see, such as `1` and `"1"`;
// written apart, in order, the newer wins
const CARDINALITY_VIOLATION = "21000";

/**
 * Whether Postgres refused the data itself: SQLSTATE class 22 (data exception), 23 (integrity constraint), or two
 * rows of one upsert that hit the same row.
 */
export const isDataError = (error: unknown): boolean => {
  if (!(error instanceof Error) || !("code" in error) || typeof error.code !== "string") {
    return false;
  }
  return error.code.startsWith("22") || error.code.startsWith("23") || error.code === CARDINALITY_VIOLATION;
};

const merge = (first: Settled, second: Settled): Settled => ({
  written: [...first.written, ...second.written],
  rejected: [...first.rejected, ...second.rejected],
  pending: [...first.pending, ...second.pending],
  failure: first.failure === NO_FAILURE ? second.failure : first.failure,
});

/** Whether `settled` ended on a failure that is not the rows' own. */
export const hasFailed = (settled: Settled): boolean => settled.failure !== NO_FAILURE;

/**
 * Writes `rows` with `write`, one transaction. When Postgres refuses the data, it halves the rows until the rejected
 * ones are alone: the good rows are written, the rest are returned as rejected. The depth is log2 of the rows, which
 * a flush limits to 500. Any other failure stops the split and leaves the undecided rows pending, for a retry.
 */
export const settle = async (
  rows: readonly QueuedRow[],
  write: (rows: readonly QueuedRow[]) => Promise<void>,
): Promise<Settled> => {
  try {
    await write(rows);
    return { written: [...rows], rejected: [], pending: [], failure: NO_FAILURE };
  } catch (error) {
    if (!isDataError(error)) {
      return { written: [], rejected: [], pending: [...rows], failure: error };
    }
    const [only] = rows;
    if (only !== undefined && rows.length === 1) {
      return { written: [], rejected: [{ entry: only, error }], pending: [], failure: NO_FAILURE };
    }
    const middle = Math.ceil(rows.length / 2);
    const first = await settle(rows.slice(0, middle), write);
    // A failure in the first half leaves the second untried: it stays pending with it
    if (hasFailed(first)) {
      return { ...first, pending: [...first.pending, ...rows.slice(middle)] };
    }
    return merge(first, await settle(rows.slice(middle), write));
  }
};
