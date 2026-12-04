import { DEFAULT_PAGE_LIMIT } from "@micafox/hub-core/schema";
import { CamelCasePlugin, sql } from "kysely";
import type { RawBuilder, Selectable, Transaction } from "kysely";

import { decodeCursor, encodeCursor } from "./cursor.js";
import { normalizePrefix } from "./file-path.js";
import type { BreakpointFields } from "./state.js";
import type { BreakpointTables, BreakpointsTable, EnvironmentsTable } from "./tables.js";
import type { BreakpointState, ListRequest } from "../../schema/index.js";

/** A breakpoint as its table holds it. */
export type BreakpointRow = Selectable<BreakpointsTable>;

/** The environment a breakpoint belongs to. */
export type EnvironmentRow = Selectable<EnvironmentsTable>;

/** What a new breakpoint is given; the table fills in its id, its counters and its generations. */
export interface NewBreakpoint {
  environment: EnvironmentRow;
  fields: Pick<BreakpointFields, "file" | "line" | "service" | "labels" | "limits" | "hitLimit" | "expiresAt">;
  createdBy: string;
  at: Date;
}

/** A page of breakpoints: `nextCursor` is missing on the last one. */
export interface BreakpointPage {
  rows: BreakpointRow[];
  nextCursor?: string;
}

// `HubTables` knows no table; columns are `snake_case` in the database. The keys inside `jsonb` values, such as a
// label `k8s_namespace`, are the user's and stay as written
const camelCase = new CamelCasePlugin({ maintainNestedObjectKeys: true });
const tables = (trx: Transaction<unknown>): Transaction<BreakpointTables> =>
  trx.$extendTables<BreakpointTables>().withPlugin(camelCase);

const timestamp = (at: Date | number): RawBuilder<Date> => sql<Date>`${new Date(at).toISOString()}::timestamptz`;

// The same rule as `deriveState`, in SQL, at the hub's time `nowMs`: docs/architecture/hub/debugger.md#data
const stateCondition = (state: BreakpointState, nowMs: number): RawBuilder<boolean> => {
  const now = timestamp(nowMs);
  switch (state) {
    case "disabled":
      return sql<boolean>`not enabled`;
    case "expired":
      return sql<boolean>`enabled and expires_at <= ${now}`;
    case "done":
      return sql<boolean>`enabled and expires_at > ${now} and hits >= hit_limit`;
    case "active":
      return sql<boolean>`enabled and expires_at > ${now} and hits < hit_limit`;
  }
};

/** The scoped organization's environment `environmentId`, or `undefined`. */
export const findEnvironment = async (
  trx: Transaction<unknown>,
  environmentId: string,
): Promise<EnvironmentRow | undefined> =>
  await tables(trx)
    .selectFrom("environments")
    .select(["id", "orgId", "projectId"])
    .where("id", "=", environmentId)
    .executeTakeFirst();

/**
 * Holds the environment's breakpoints for one change until the transaction ends, so two changes never both pass the
 * active cap. An advisory lock rather than a row lock: `FOR UPDATE` on the environment would also wait on every
 * instance and key insert, whose foreign keys share its row.
 */
export const lockEnvironment = async (trx: Transaction<unknown>, environmentId: string): Promise<void> => {
  await sql`select pg_advisory_xact_lock(hashtextextended(${`micafox.debugger.environment.${environmentId}`}, 0))`.execute(
    trx,
  );
};

/** How many breakpoints of the environment are active at `nowMs`, leaving out `exceptId`. */
export const countActive = async (
  trx: Transaction<unknown>,
  scope: { environmentId: string; nowMs: number; exceptId?: string },
): Promise<number> => {
  let query = tables(trx)
    .selectFrom("debugger_breakpoints")
    .select(sql<number>`count(*)::int`.as("count"))
    .where("environmentId", "=", scope.environmentId)
    .where(stateCondition("active", scope.nowMs));
  if (scope.exceptId !== undefined) {
    query = query.where("id", "<>", scope.exceptId);
  }
  const row = await query.executeTakeFirst();
  return row?.count ?? 0;
};

/** Inserts a breakpoint with generation 1 and revision 1. */
export const insertBreakpoint = async (
  trx: Transaction<unknown>,
  breakpoint: NewBreakpoint,
): Promise<BreakpointRow> => {
  const { environment, fields, at } = breakpoint;
  return await tables(trx)
    .insertInto("debugger_breakpoints")
    .values({
      orgId: environment.orgId,
      projectId: environment.projectId,
      environmentId: environment.id,
      file: fields.file,
      line: fields.line,
      service: fields.service,
      labels: JSON.stringify(fields.labels),
      limits: JSON.stringify(fields.limits),
      hitLimit: fields.hitLimit,
      expiresAt: fields.expiresAt,
      enabled: true,
      generation: 1,
      placedGeneration: 1,
      revision: 1,
      createdBy: breakpoint.createdBy,
      createdAt: at,
      updatedAt: at,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
};

/** The scoped organization's breakpoint `breakpointId`, or `undefined`. */
export const findBreakpoint = async (
  trx: Transaction<unknown>,
  breakpointId: string,
): Promise<BreakpointRow | undefined> =>
  await tables(trx).selectFrom("debugger_breakpoints").selectAll().where("id", "=", breakpointId).executeTakeFirst();

/** `findBreakpoint`, holding the row until the transaction ends; take the environment's lock first. */
export const lockBreakpoint = async (
  trx: Transaction<unknown>,
  breakpointId: string,
): Promise<BreakpointRow | undefined> =>
  await tables(trx)
    .selectFrom("debugger_breakpoints")
    .selectAll()
    .where("id", "=", breakpointId)
    .forUpdate()
    .executeTakeFirst();

/** Writes a person's change of the breakpoint's fields at `at`. */
export const updateBreakpoint = async (
  trx: Transaction<unknown>,
  change: { breakpointId: string; fields: BreakpointFields; at: Date },
): Promise<BreakpointRow> => {
  const { fields } = change;
  return await tables(trx)
    .updateTable("debugger_breakpoints")
    .set({
      file: fields.file,
      line: fields.line,
      service: fields.service,
      labels: JSON.stringify(fields.labels),
      limits: JSON.stringify(fields.limits),
      hitLimit: fields.hitLimit,
      expiresAt: fields.expiresAt,
      enabled: fields.enabled,
      generation: fields.generation,
      placedGeneration: fields.placedGeneration,
      revision: fields.revision,
      updatedAt: change.at,
    })
    .where("id", "=", change.breakpointId)
    .returningAll()
    .executeTakeFirstOrThrow();
};

/** Deletes the breakpoint, and its statuses with it; `undefined` when the organization has none of that id. */
export const deleteBreakpoint = async (
  trx: Transaction<unknown>,
  breakpointId: string,
): Promise<BreakpointRow | undefined> =>
  await tables(trx).deleteFrom("debugger_breakpoints").where("id", "=", breakpointId).returningAll().executeTakeFirst();

/**
 * Every breakpoint of the environment that expires after `expiresAfter`, counters included: what the cache loads.
 * Older ones are left out, so an environment's cache stays within what its people still use.
 */
export const listForCache = async (
  trx: Transaction<unknown>,
  scope: { environmentId: string; expiresAfter: Date },
): Promise<BreakpointRow[]> =>
  await tables(trx)
    .selectFrom("debugger_breakpoints")
    .selectAll()
    .where("environmentId", "=", scope.environmentId)
    .where("expiresAt", ">", scope.expiresAfter)
    .execute();

/**
 * Grows the generation of an enabled breakpoint that is still at `generation` and has more than `minLeftMs` left at
 * `nowMs`, in one statement so a change made at the same time wins; `revision` and `placedGeneration` stay. Answers
 * the row, or `undefined` when none matched.
 */
export const bumpGeneration = async (
  trx: Transaction<unknown>,
  bump: { breakpointId: string; generation: number; nowMs: number; minLeftMs: number },
): Promise<BreakpointRow | undefined> =>
  await tables(trx)
    .updateTable("debugger_breakpoints")
    .set({ generation: sql<number>`generation + 1`, updatedAt: new Date(bump.nowMs) })
    .where("id", "=", bump.breakpointId)
    .where("generation", "=", bump.generation)
    .where("enabled", "=", true)
    .where(sql<boolean>`expires_at > ${timestamp(bump.nowMs + bump.minLeftMs)}`)
    .returningAll()
    .executeTakeFirst();

/**
 * A page of the environment's breakpoints, newest first with the id to break a tie, filtered by the state at
 * `nowMs` and by a prefix of `file`, taken as it is: `%` and `_` match only themselves.
 */
export const listBreakpoints = async (
  trx: Transaction<unknown>,
  scope: { environmentId: string; nowMs: number },
  request: ListRequest,
): Promise<BreakpointPage> => {
  // Validation fills in the default `limit`, which the type cannot know
  const limit = request.limit ?? DEFAULT_PAGE_LIMIT;
  let query = tables(trx)
    .selectFrom("debugger_breakpoints")
    .selectAll()
    .where("environmentId", "=", scope.environmentId)
    .orderBy("createdAt", "desc")
    .orderBy("id")
    .limit(limit + 1);
  if (request.state !== undefined) {
    query = query.where(stateCondition(request.state, scope.nowMs));
  }
  if (request.file !== undefined) {
    query = query.where(sql<boolean>`starts_with(file, ${normalizePrefix(request.file)})`);
  }
  if (request.cursor !== undefined) {
    const after = decodeCursor(request.cursor);
    const createdAt = timestamp(Date.parse(after.createdAt));
    query = query.where(sql<boolean>`(created_at < ${createdAt} or (created_at = ${createdAt} and id > ${after.id}))`);
  }
  const rows = await query.execute();
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return {
    rows: page,
    ...(rows.length > limit && last !== undefined
      ? { nextCursor: encodeCursor({ createdAt: last.createdAt.toISOString(), id: last.id }) }
      : {}),
  };
};
