import type { QueueSize } from "./queue.js";

/** Why a row never reached Postgres. */
export type DropReason = "queue-full" | "rejected" | "stopped";

/** What the writer has done since it started; the metrics read it. */
export interface WriterStats {
  writtenRows: number;
  /** Rows waiting or in a flush. */
  queuedRows: number;
  queuedBytes: number;
  droppedRows: Record<DropReason, number>;
}

/** The writer's counters. */
export interface Counters {
  recordWritten: (rows: number) => void;
  recordDropped: (reason: DropReason, rows: number) => void;
  snapshot: (queue: QueueSize) => WriterStats;
}

export const createCounters = (): Counters => {
  let writtenRows = 0;
  const droppedRows: Record<DropReason, number> = { "queue-full": 0, rejected: 0, stopped: 0 };
  return {
    recordWritten: (rows) => {
      writtenRows += rows;
    },
    recordDropped: (reason, rows) => {
      droppedRows[reason] += rows;
    },
    snapshot: (queue) => ({
      writtenRows,
      queuedRows: queue.rows,
      queuedBytes: queue.bytes,
      droppedRows: { ...droppedRows },
    }),
  };
};
