import type { ProtocolAccess } from "@micafox/hub-core";

import type { StatusStore, StoredStatus } from "./store.js";

/** The table the statuses are written to, and the columns of its unique index. */
const TABLE = "debugger_breakpoint_statuses";
const KEY = ["breakpoint_id", "instance_id"] as const;

/** What writing the statuses needs. */
export interface StatusFlushOptions {
  store: StatusStore;
  access: Pick<ProtocolAccess, "writer" | "publish" | "timers">;
  log: { error: (fields: { err: unknown }, message: string) => void };
  /** Statuses are written, and their event published, at most this often. */
  intervalMs: number;
}

/** Writes the recorded statuses through the write queue, and tells the screens. */
export interface StatusFlush {
  /** Notes that a status was recorded: the next write is at most `intervalMs` away. */
  changed: () => void;
  /** Cancels the timer and writes what is recorded now; the module's stop calls it. */
  stop: () => void;
}

// Columns are `snake_case` in the table, which the writer takes as they are
const rowOf = (status: StoredStatus): Record<string, unknown> => {
  const columns: Array<[string, unknown]> = [
    ["breakpoint_id", status.breakpointId],
    ["instance_id", status.instanceId],
    ["status", status.status],
    ["message", status.message ?? null],
    ["generation", status.generation],
    ["updated_at", new Date(status.updatedAtMs).toISOString()],
  ];
  return Object.fromEntries(columns);
};

/**
 * Writes what the store recorded since the last time with `writer.upsert`, then publishes `debugger.statuses.changed`
 * once for each environment that had a change. A timer makes it one write and one event per interval, however many
 * statuses arrive.
 */
export const createStatusFlush = (options: StatusFlushOptions): StatusFlush => {
  const { store, access, log } = options;
  let timer: NodeJS.Timeout | undefined;

  const flush = (): void => {
    const environments = new Map<string, string>();
    for (const status of store.takeChanged()) {
      try {
        access.writer.upsert(TABLE, status.orgId, rowOf(status), KEY);
        environments.set(status.environmentId, status.orgId);
      } catch (error) {
        // A bug of the caller, never the row's data: the writer drops what Postgres rejects
        log.error({ err: error }, "debugger.status-queue-failed");
      }
    }
    for (const [environmentId, orgId] of environments) {
      access.publish({ type: "debugger.statuses.changed", orgId, environmentId, data: { environmentId } });
    }
  };

  return {
    changed: () => {
      timer ??= access.timers.setTimeout(() => {
        timer = undefined;
        flush();
      }, options.intervalMs);
    },
    stop: () => {
      if (timer !== undefined) {
        access.timers.clearTimeout(timer);
        timer = undefined;
      }
      flush();
    },
  };
};
