import { createFlushLoop } from "./flush-loop.js";
import type { FlushLoop } from "./flush-loop.js";
import { createFlush } from "./flush.js";
import type { Transact } from "./flush.js";
import { createQueue } from "./queue.js";
import type { Queue, QueuedRow } from "./queue.js";
import { createCounters } from "./stats.js";
import type { Counters, WriterStats } from "./stats.js";
import type { Timers } from "../../observability/index.js";

export type { Transact } from "./flush.js";
export type { DropReason, WriterStats } from "./stats.js";

/** What the write queue needs from the hub. */
export interface WriterOptions {
  transact: Transact;
  /** `MICAFOX_WRITE_QUEUE_MAX_BYTES`. */
  maxBytes: number;
  timers: Timers;
  /** The wait before retry `attempt` (0 first), while Postgres is down or a flush fails for another reason. */
  retryDelayMs: (attempt: number) => number;
  warnCollapsed: (key: string, fields: Record<string, unknown>, message: string) => void;
}

/** The write queue: docs/architecture/hub/database.md#writing-in-batches. */
export interface Writer {
  /** Queues `row` for `table` as a row of `orgId`; its `org_id` is always `orgId`. Never throws for the row's data. */
  insert: (table: string, orgId: string, row: Readonly<Record<string, unknown>>) => void;
  /**
   * Queues `row` like `insert`, but as `INSERT … ON CONFLICT (key) DO UPDATE`; a newer row of the same table,
   * organization and `key` values replaces the queued one. `key` names the columns of a unique index, which may
   * include `org_id`. Throws `RangeError`, a bug of the caller, when `key` is empty or the row leaves a column of it
   * unset; never for the row's data.
   */
  upsert: (
    table: string,
    orgId: string,
    ...target: [row: Readonly<Record<string, unknown>>, key: readonly string[]]
  ) => void;
  stats: () => WriterStats;
  /** Writes what is queued for up to 5 s, then drops the rest and counts it; rows queued afterwards are dropped. */
  stop: () => Promise<void>;
}

const STOP_BUDGET_MS = 5000;

// The size of a row in the queue: its JSON, which is close to what its values weigh; undefined when it has none
const estimateBytes = (row: Readonly<Record<string, unknown>>): number | undefined => {
  try {
    return Buffer.byteLength(JSON.stringify(row));
  } catch {
    // A BigInt or a cycle: Postgres could not take the row either
    return undefined;
  }
};

// `org_id` is always set: the writer gives every row its organization
const assertKey = (row: Readonly<Record<string, unknown>>, key: readonly string[]): void => {
  if (key.length === 0 || key.some((column) => column !== "org_id" && row[column] === undefined)) {
    throw new RangeError("writer.upsert() takes a key of columns that the row sets");
  }
};

interface Parts {
  queue: Queue;
  counters: Counters;
  loop: FlushLoop;
  options: WriterOptions;
}

// Queues a row, or drops and counts it; whatever the reason, nothing throws into the caller
const createEnqueue = (parts: Parts, isStopped: () => boolean): ((entry: Omit<QueuedRow, "bytes">) => void) => {
  const { queue, counters, loop, options } = parts;
  return (entry) => {
    const bytes = estimateBytes(entry.row);
    if (isStopped()) {
      counters.recordDropped("stopped", 1);
    } else if (bytes === undefined) {
      counters.recordDropped("rejected", 1);
      options.warnCollapsed(
        "db.writer.unserializable",
        { table: entry.table },
        "A row that cannot be written is dropped",
      );
    } else if (queue.add({ ...entry, bytes })) {
      loop.onQueued();
    } else {
      counters.recordDropped("queue-full", 1);
      options.warnCollapsed(
        "db.writer.queue-full",
        { maxBytes: options.maxBytes },
        "The write queue is full: rows are dropped",
      );
    }
  };
};

// Drains for the budget, then gives up on what is left: the rows still waiting, and a flush still in flight
const createStop = (parts: Parts, giveUp: () => void): (() => Promise<void>) => {
  const { queue, counters, loop, options } = parts;
  return async () => {
    let deadline: NodeJS.Timeout | undefined;
    const outOfTime = new Promise<void>((resolve) => {
      deadline = options.timers.setTimeout(() => {
        giveUp();
        loop.wake();
        resolve();
      }, STOP_BUDGET_MS);
    });
    await Promise.race([loop.drain(), outOfTime]);
    if (deadline !== undefined) {
      options.timers.clearTimeout(deadline);
    }
    giveUp();
    counters.recordDropped("stopped", queue.clear().length);
  };
};

/** Creates the write queue and its flush loop; nothing runs until a row is queued. */
export const createWriter = (options: WriterOptions): Writer => {
  const queue = createQueue(options.maxBytes);
  const counters = createCounters();
  let isStopped = false;
  let isGivenUp = false;
  const flush = createFlush({
    queue,
    transact: options.transact,
    counters,
    warnCollapsed: options.warnCollapsed,
    shouldRetry: () => !isGivenUp,
  });
  const loop = createFlushLoop({
    queue,
    flush,
    timers: options.timers,
    retryDelayMs: options.retryDelayMs,
    isGivenUp: () => isGivenUp,
  });
  const parts: Parts = { queue, counters, loop, options };
  const enqueue = createEnqueue(parts, () => isStopped);
  const stopDraining = createStop(parts, () => {
    isGivenUp = true;
  });

  return {
    insert: (table, orgId, row) => {
      enqueue({ table, orgId, row, key: undefined });
    },
    upsert: (table, orgId, ...target) => {
      const [row, key] = target;
      assertKey(row, key);
      enqueue({ table, orgId, row, key });
    },
    stats: () => counters.snapshot(queue.size()),
    stop: async () => {
      isStopped = true;
      await stopDraining();
    },
  };
};
