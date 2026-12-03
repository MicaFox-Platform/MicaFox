import { DummyDriver, Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from "kysely";
import { describe, expect, it } from "vitest";

import type { QueuedRow } from "../queue.js";
import { buildStatements } from "../statements.js";

const ORG = "0b6f3a52-6a3e-4e55-9d0c-6f1c1d2b8a01";

// Compiles without a database
const compiler = new Kysely<unknown>({
  dialect: {
    createAdapter: () => new PostgresAdapter(),
    createDriver: () => new DummyDriver(),
    createIntrospector: (db) => new PostgresIntrospector(db),
    createQueryCompiler: () => new PostgresQueryCompiler(),
  },
});

const row = (table: string, values: Record<string, unknown>, key?: string[]): QueuedRow => ({
  table,
  orgId: ORG,
  row: values,
  key,
  bytes: 1,
});

const compiled = (rows: readonly QueuedRow[]): Array<{ sql: string; parameters: readonly unknown[] }> =>
  buildStatements(rows).map(({ statement }) => {
    const { sql, parameters } = statement.compile(compiler);
    return { sql, parameters };
  });

describe("buildStatements", () => {
  it("writes the rows of a table in one multi-row insert with the organization on every row", () => {
    const statements = compiled([row("notes", { body: "a" }), row("notes", { body: "b" })]);

    expect(statements).toEqual([
      {
        sql: 'insert into "notes" ("body", "org_id") values ($1, $2), ($3, $4)',
        parameters: ["a", ORG, "b", ORG],
      },
    ]);
  });

  it("takes the organization from the queue, whatever the row says", () => {
    const [statement] = compiled([
      row(
        "notes",
        Object.fromEntries([
          ["body", "a"],
          ["org_id", "4d1e9c07-21b4-4f0a-8c3e-0a9f7e5d6b02"],
        ]),
      ),
    ]);

    expect(statement?.parameters).toEqual(["a", ORG]);
  });

  it("leaves a column set to undefined to its default", () => {
    const [statement] = compiled([row("notes", { body: "a", title: undefined })]);

    expect(statement?.sql).toBe('insert into "notes" ("body", "org_id") values ($1, $2)');
  });

  it("writes rows of other tables or with other columns in statements of their own, in the order they came", () => {
    const statements = compiled([
      row("notes", { body: "a" }),
      row("tasks", { title: "t" }),
      row("notes", { body: "b", title: "x" }),
    ]);

    expect(statements.map(({ sql }) => sql)).toEqual([
      'insert into "notes" ("body", "org_id") values ($1, $2)',
      'insert into "tasks" ("org_id", "title") values ($1, $2)',
      'insert into "notes" ("body", "org_id", "title") values ($1, $2, $3)',
    ]);
  });

  it("updates every column but the key and the organization when an upsert conflicts", () => {
    const [statement] = compiled([row("notes", { id: 1, body: "a", title: "x" }, ["id"])]);

    expect(statement?.sql).toBe(
      'insert into "notes" ("body", "id", "org_id", "title") values ($1, $2, $3, $4) ' +
        'on conflict ("id") do update set "body" = excluded."body", "title" = excluded."title"',
    );
  });

  it("does nothing on a conflict when the row holds only its key", () => {
    const [statement] = compiled([row("seen", { id: 1 }, ["id"])]);

    expect(statement?.sql).toBe('insert into "seen" ("id", "org_id") values ($1, $2) on conflict ("id") do nothing');
  });

  it("never mixes upserts of different keys, nor an upsert with an insert", () => {
    const statements = compiled([
      row("notes", { id: 1 }, ["id"]),
      row("notes", { id: 2 }),
      row("notes", { id: 3 }, ["id", "org_id"]),
    ]);

    expect(statements).toHaveLength(3);
  });

  it("splits a table's rows before a statement would pass Postgres' 65535 parameters", () => {
    const columns = Object.fromEntries(Array.from({ length: 99 }, (_, index) => [`c${String(index)}`, index]));
    const rows = Array.from({ length: 1000 }, () => row("wide", columns));

    const statements = buildStatements(rows);

    // 99 columns and org_id: 100 parameters a row, 655 rows a statement
    expect(statements.map(({ rows: chunk }) => chunk.length)).toEqual([655, 345]);
  });

  it("quotes names, so a column or table named like SQL stays a name", () => {
    const [statement] = compiled([row('we"ird', { 'co"l': 1 })]);

    expect(statement?.sql).toBe('insert into "we""ird" ("co""l", "org_id") values ($1, $2)');
  });
});
