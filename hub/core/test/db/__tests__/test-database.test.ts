import { sql } from "kysely";
import { describe, expect, it } from "vitest";

import { isOnPostgres, openSharedTestDatabase, ORG_A } from "../test-database.js";
import type { TestDatabase } from "../test-database.js";

const countOf = async (test: TestDatabase, table: string): Promise<number> => {
  const { rows } = await sql<{ count: string }>`select count(*) as count from ${sql.table(table)}`.execute(
    test.db.global,
  );
  return Number(rows[0]?.count);
};

const tablesOf = async (test: TestDatabase): Promise<string[]> => {
  const { rows } = await sql<{ tablename: string }>`
    select tablename from pg_tables where schemaname = 'public' order by tablename
  `.execute(test.db.global);
  return rows.map((row) => row.tablename);
};

// A test of the file before the one that checks what it left: what it wrote, closed as a test closes it
const openAfter = async (write: (test: TestDatabase) => Promise<void>): Promise<TestDatabase> => {
  const before = await openSharedTestDatabase();
  await write(before);
  await before.close();
  return await openSharedTestDatabase();
};

// On Postgres every test gets a scratch database of its own, so there is nothing shared to reset
describe.skipIf(isOnPostgres)("openSharedTestDatabase", () => {
  it("gives the next test of the file the same database", async () => {
    const before = await openSharedTestDatabase();
    await before.close();

    const next = await openSharedTestDatabase();

    expect(next.db).toBe(before.db);
    await next.close();
  });

  it("gives the next test none of the rows the one before wrote", async () => {
    const next = await openAfter(async (test) => {
      await test.db.system("test: add an organization", async (trx) => {
        await sql`insert into orgs (id, name) values (${ORG_A}, 'Acme')`.execute(trx);
      });
    });

    expect(await countOf(next, "orgs")).toBe(0);
    await next.close();
  });

  it("drops a table the test before made", async () => {
    const next = await openAfter(async (test) => {
      await sql`create table leftover (id int)`.execute(test.db.global);
    });

    expect(await tablesOf(next)).not.toContain("leftover");
    await next.close();
  });

  it("keeps the history of the migrations, so migrating it again runs nothing", async () => {
    const next = await openAfter(async () => {
      await Promise.resolve();
    });

    expect(await countOf(next, "micafox_migrations_core")).toBeGreaterThan(0);
    await next.close();
  });

  it("gives the next test an empty log", async () => {
    const next = await openAfter(async (test) => {
      test.logger.info("from the test before");
      await Promise.resolve();
    });

    expect(next.log.lines()).toEqual([]);
    await next.close();
  });

  it("rethrows a reset that failed", async () => {
    const before = await openSharedTestDatabase();
    await before.db.close();

    await expect(before.close()).rejects.toThrow(Error);
  });

  it("opens a new database for the next test after a reset that failed", async () => {
    const before = await openSharedTestDatabase();
    await before.db.close();
    await before.close().catch(() => undefined);

    const next = await openSharedTestDatabase();

    expect(next.db).not.toBe(before.db);
    await next.close();
  });
});
