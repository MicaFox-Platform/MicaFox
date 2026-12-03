import { sql } from "kysely";
import type { RawBuilder } from "kysely";

import type { QueuedRow } from "./queue.js";

/** The statements of one organization's rows, each a multi-row `INSERT` into one table. */
export interface OrgStatement {
  /** The rows the statement writes, in order. */
  rows: readonly QueuedRow[];
  statement: RawBuilder<unknown>;
}

// Postgres takes at most 65535 parameters in one statement
const MAX_PARAMETERS = 65_535;
const ORG_COLUMN = "org_id";

// The columns a row sets: a key with `undefined` is left to the column's default, and `org_id` is always the group's
const columnsOf = (entry: QueuedRow): string[] =>
  [...new Set([...Object.keys(entry.row).filter((name) => entry.row[name] !== undefined), ORG_COLUMN])].sort();

const valueOf = (entry: QueuedRow, column: string): unknown =>
  column === ORG_COLUMN ? entry.orgId : entry.row[column];

// A statement writes rows that name the same table, the same conflict key and the same columns
const groupId = (entry: QueuedRow, columns: readonly string[]): string =>
  JSON.stringify([entry.table, entry.key ?? null, columns]);

const upsertClause = (key: readonly string[], columns: readonly string[]): RawBuilder<unknown> => {
  const target = sql.join(key.map((column) => sql.id(column)));
  const updated = columns.filter((column) => column !== ORG_COLUMN && !key.includes(column));
  if (updated.length === 0) {
    return sql` on conflict (${target}) do nothing`;
  }
  const assignments = updated.map((column) => sql`${sql.id(column)} = excluded.${sql.id(column)}`);
  return sql` on conflict (${target}) do update set ${sql.join(assignments)}`;
};

interface Group {
  table: string;
  key: readonly string[] | undefined;
  columns: readonly string[];
  rows: QueuedRow[];
}

const statementOf = (group: Group, rows: readonly QueuedRow[]): RawBuilder<unknown> => {
  const { columns } = group;
  const names = sql.join(columns.map((column) => sql.id(column)));
  const tuples = rows.map((entry) => sql`(${sql.join(columns.map((column) => valueOf(entry, column)))})`);
  const insert = sql`insert into ${sql.table(group.table)} (${names}) values ${sql.join(tuples)}`;
  return group.key === undefined ? insert : sql`${insert}${upsertClause(group.key, columns)}`;
};

/**
 * Turns the rows of one organization into statements: one multi-row statement per table, conflict key and set of
 * columns, split where a statement would pass the parameter limit. The order of rows is kept within a statement.
 */
export const buildStatements = (rows: readonly QueuedRow[]): OrgStatement[] => {
  const groups = new Map<string, Group>();
  for (const entry of rows) {
    const columns = columnsOf(entry);
    const id = groupId(entry, columns);
    const group = groups.get(id) ?? { table: entry.table, key: entry.key, columns, rows: [] };
    group.rows.push(entry);
    groups.set(id, group);
  }
  const statements: OrgStatement[] = [];
  for (const group of groups.values()) {
    const rowsPerStatement = Math.max(1, Math.floor(MAX_PARAMETERS / group.columns.length));
    for (let from = 0; from < group.rows.length; from += rowsPerStatement) {
      const chunk = group.rows.slice(from, from + rowsPerStatement);
      statements.push({ rows: chunk, statement: statementOf(group, chunk) });
    }
  }
  return statements;
};
