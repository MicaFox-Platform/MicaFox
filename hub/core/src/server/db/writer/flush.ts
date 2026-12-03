import { sql } from "kysely";
import type { Transaction } from "kysely";

import type { Queue, QueuedRow } from "./queue.js";
import { settle } from "./rejected-rows.js";
import type { Rejection } from "./rejected-rows.js";
import { buildStatements } from "./statements.js";
import type { Counters } from "./stats.js";

/** Runs `run` in one transaction, which sets no organization itself: the flush sets each group's. */
export type Transact = (run: (trx: Transaction<unknown>) => Promise<void>) => Promise<void>;

/** A flush takes at most this many rows. */
export const FLUSH_ROWS = 500;

const groupByOrg = (rows: readonly QueuedRow[]): Map<string, QueuedRow[]> => {
  const groups = new Map<string, QueuedRow[]>();
  for (const entry of rows) {
    const group = groups.get(entry.orgId) ?? [];
    group.push(entry);
    groups.set(entry.orgId, group);
  }
  return groups;
};

// For each organization `micafox.org_id` is set for the transaction, so row-level security checks every row of its
// multi-row statements against its own organization
const writeRows = async (transact: Transact, rows: readonly QueuedRow[]): Promise<void> => {
  const groups = groupByOrg(rows);
  await transact(async (trx) => {
    for (const [orgId, orgRows] of groups) {
      await sql`select set_config('micafox.org_id', ${orgId}, true)`.execute(trx);
      for (const { statement } of buildStatements(orgRows)) {
        await statement.execute(trx);
      }
    }
  });
};

type Warn = (key: string, fields: Record<string, unknown>, message: string) => void;

// Only the SQLSTATE, the constraint and the column: Postgres' message and detail quote the rejected values
const reasonOf = (error: unknown): Record<string, unknown> => {
  if (typeof error !== "object" || error === null) {
    return {};
  }
  const fields: Record<string, unknown> = {};
  for (const name of ["code", "constraint", "column"]) {
    const value: unknown = Reflect.get(error, name);
    if (typeof value === "string") {
      fields[name] = value;
    }
  }
  return fields;
};

const warnRejected = (warn: Warn, rejected: readonly Rejection[]): void => {
  const byTable = new Map<string, Rejection[]>();
  for (const rejection of rejected) {
    const sameTable = byTable.get(rejection.entry.table) ?? [];
    sameTable.push(rejection);
    byTable.set(rejection.entry.table, sameTable);
  }
  for (const [table, rejections] of byTable) {
    const [first] = rejections;
    warn(
      `db.writer.rejected.${table}`,
      { table, rows: rejections.length, ...reasonOf(first?.error) },
      "Postgres rejected rows of the table: they are dropped",
    );
  }
};

/** What a flush needs besides its rows. */
export interface FlushOptions {
  queue: Queue;
  transact: Transact;
  counters: Counters;
  warnCollapsed: Warn;
  /** Whether rows that could not be written go back to the queue; false once the stop has given up. */
  shouldRetry: () => boolean;
}

/**
 * Creates the flush: it takes up to 500 rows and writes them in one transaction. Rows Postgres rejects are dropped
 * and counted; rows that could not be written for another reason go back to the queue. The flush settles with
 * whether the rows it took were decided; it never throws.
 */
export const createFlush = (options: FlushOptions): (() => Promise<boolean>) => {
  const { queue, counters, warnCollapsed } = options;
  return async () => {
    const rows = queue.take(FLUSH_ROWS);
    if (rows.length === 0) {
      return true;
    }
    const settled = await settle(rows, async (batch) => {
      await writeRows(options.transact, batch);
    });
    queue.release([...settled.written, ...settled.rejected.map(({ entry }) => entry)]);
    counters.recordWritten(settled.written.length);
    counters.recordDropped("rejected", settled.rejected.length);
    warnRejected(warnCollapsed, settled.rejected);
    if (settled.pending.length === 0) {
      return true;
    }
    if (options.shouldRetry()) {
      queue.restore(settled.pending);
      warnCollapsed(
        "db.writer.unavailable",
        { err: settled.failure, rows: settled.pending.length },
        "Writing the queued rows failed: retrying with backoff",
      );
    } else {
      queue.release(settled.pending);
      counters.recordDropped("stopped", settled.pending.length);
    }
    return false;
  };
};
