import { sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";

import { addNote, createNotes, notesOf, openTestDatabase, ORG_A, ORG_B } from "../../../../../test/db/test-database.js";
import type { TestDatabase } from "../../../../../test/db/test-database.js";
import { waitForEvent } from "../../../../../test/server/wait-for-event.js";
import { addOrgPolicy } from "../../index.js";

const opened: TestDatabase[] = [];

const openWithNotes = async (): Promise<TestDatabase> => {
  const test = await openTestDatabase();
  opened.push(test);
  await createNotes(test.db);
  return test;
};

afterEach(async () => {
  await Promise.all(
    opened.splice(0).map(async (test) => {
      await test.close();
    }),
  );
});

describe("the writer on a database", () => {
  it("writes each organization's rows so that only that organization sees them", async () => {
    const { db } = await openWithNotes();
    db.writer.insert("notes", ORG_A, { body: "a1" });
    db.writer.insert("notes", ORG_B, { body: "b1" });
    db.writer.insert("notes", ORG_A, { body: "a2" });

    await db.writer.stop();

    expect(await notesOf(db, ORG_A)).toEqual(["a1", "a2"]);
    expect(await notesOf(db, ORG_B)).toEqual(["b1"]);
  });

  it("writes a flush of several organizations in one transaction and one statement per organization", async () => {
    const { db } = await openWithNotes();
    db.writer.insert("notes", ORG_A, { body: "a1" });
    db.writer.insert("notes", ORG_B, { body: "b1" });
    db.writer.insert("notes", ORG_A, { body: "a2" });
    db.writer.insert("notes", ORG_B, { body: "b2" });

    await db.writer.stop();

    const { rows } = await db.system("test: which transaction and statement wrote each row", async (trx) => {
      return await sql<{ transactions: string; statements: string }>`
        select count(distinct xmin::text) as transactions, count(distinct cmin::text) as statements from notes
      `.execute(trx);
    });
    expect(rows).toEqual([{ transactions: "1", statements: "2" }]);
  });

  it("writes the organization it was given, whatever org_id the row says", async () => {
    const { db } = await openWithNotes();
    db.writer.insert(
      "notes",
      ORG_A,
      Object.fromEntries([
        ["body", "mine"],
        ["org_id", ORG_B],
      ]),
    );

    await db.writer.stop();

    expect(await notesOf(db, ORG_A)).toEqual(["mine"]);
    expect(await notesOf(db, ORG_B)).toEqual([]);
  });

  it("updates the row of the same key when an upsert conflicts with one that was already written", async () => {
    const { db } = await openWithNotes();
    db.writer.upsert("notes", ORG_A, { id: 1, body: "old" }, ["id"]);
    await waitForEvent(() => {
      expect(db.writer.stats().writtenRows).toBe(1);
    });

    db.writer.upsert("notes", ORG_A, { id: 1, body: "new" }, ["id"]);

    await waitForEvent(() => {
      expect(db.writer.stats().writtenRows).toBe(2);
    });
    expect(await notesOf(db, ORG_A)).toEqual(["new"]);
  });

  it("writes two upserts that Postgres takes for one row apart, so the newer wins", async () => {
    const { db } = await openWithNotes();
    db.writer.upsert("notes", ORG_A, { id: 1, body: "old" }, ["id"]);
    db.writer.upsert("notes", ORG_A, { id: "1", body: "new" }, ["id"]);

    await db.writer.stop();

    expect(await notesOf(db, ORG_A)).toEqual(["new"]);
    expect(db.writer.stats().droppedRows).toEqual({ "queue-full": 0, rejected: 0, stopped: 0 });
  });

  it("lets a feature queue rows from inside a scoped callback", async () => {
    const { db } = await openWithNotes();

    await db.forOrg(ORG_A, async (trx) => {
      db.writer.insert("notes", ORG_A, { body: "from a callback" });
      await sql`select 1`.execute(trx);
    });

    await db.writer.stop();
    expect(await notesOf(db, ORG_A)).toEqual(["from a callback"]);
  });
});

describe("the writer on a database that fails", () => {
  it("keeps the rows of a table that does not exist yet and writes them once it does", async () => {
    const { db, nextWarning } = await openWithNotes();
    const warned = nextWarning();
    db.writer.insert("later", ORG_A, { body: "waited" });
    await expect(warned).resolves.toMatchObject({ key: "db.writer.unavailable", fields: { rows: 1 } });
    expect(db.writer.stats()).toMatchObject({ queuedRows: 1 });
    await sql`create table later (id serial primary key, org_id uuid not null, body text not null)`.execute(db.global);
    await addOrgPolicy(db.global, "later");

    await db.writer.stop();

    const { rows } = await db.forOrg(
      ORG_A,
      async (trx) => await sql<{ body: string }>`select body from later`.execute(trx),
    );
    expect(rows).toEqual([{ body: "waited" }]);
    expect(db.writer.stats().droppedRows).toEqual({ "queue-full": 0, rejected: 0, stopped: 0 });
  });
});

describe("the writer on a database that rejects rows", () => {
  it("drops the rows of an organization id that is not a UUID instead of retrying them", async () => {
    const { db } = await openWithNotes();
    db.writer.insert("notes", "not-a-uuid", { body: "lost" });
    db.writer.insert("notes", ORG_A, { body: "kept" });

    await db.writer.stop();

    expect(await notesOf(db, ORG_A)).toEqual(["kept"]);
    expect(db.writer.stats().droppedRows.rejected).toBe(1);
  });

  it("drops the row that breaks NOT NULL, writes the others and warns with the table", async () => {
    const { db, nextWarning } = await openWithNotes();
    const warned = nextWarning();
    db.writer.insert("notes", ORG_A, { body: "a" });
    db.writer.insert("notes", ORG_A, { body: null });
    db.writer.insert("notes", ORG_B, { body: "b" });

    await db.writer.stop();

    expect(await notesOf(db, ORG_A)).toEqual(["a"]);
    expect(await notesOf(db, ORG_B)).toEqual(["b"]);
    expect(db.writer.stats()).toMatchObject({ writtenRows: 2 });
    expect(db.writer.stats().droppedRows.rejected).toBe(1);
    await expect(warned).resolves.toMatchObject({
      key: "db.writer.rejected.notes",
      fields: { table: "notes", rows: 1, code: "23502" },
    });
  });

  it("drops the row that breaks a unique key and keeps the one that was already there", async () => {
    const { db } = await openWithNotes();
    await addNote(db, ORG_A, "first");
    db.writer.insert("notes", ORG_A, { id: 1, body: "duplicate" });
    db.writer.insert("notes", ORG_A, { id: 2, body: "other" });

    await db.writer.stop();

    expect(await notesOf(db, ORG_A)).toEqual(["first", "other"]);
    expect(db.writer.stats().droppedRows.rejected).toBe(1);
  });

  it("drops a value of the wrong type, SQLSTATE class 22, instead of retrying it", async () => {
    const { db } = await openWithNotes();
    db.writer.insert("notes", ORG_A, { id: "not a number", body: "bad id" });
    db.writer.insert("notes", ORG_A, { body: "good" });

    await db.writer.stop();

    expect(await notesOf(db, ORG_A)).toEqual(["good"]);
    expect(db.writer.stats().droppedRows.rejected).toBe(1);
  });
});
