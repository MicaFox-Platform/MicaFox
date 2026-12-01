import { sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { openTestDatabase } from "../../../../../test/db/test-database.js";
import type { TestDatabase } from "../../../../../test/db/test-database.js";
import { createKeyLookup } from "../../keys/index.js";
import { createPasswordHasher } from "../../password/index.js";
import { ensureTestSeed, TestSeedError } from "../index.js";

const GIVEN_KEY = `mfx_pk_${"g".repeat(43)}`;
const GIVEN_PASSWORD = "a given password";

let database: TestDatabase;

// Each test starts from an empty database: the seed is the only organization there is
beforeAll(async () => {
  database = await openTestDatabase({ migrated: true });
});

afterAll(async () => {
  await database.close();
});

const clear = async (): Promise<void> => {
  await database.db.system("test: empty the database", async (trx) => {
    await sql`delete from credentials`.execute(trx);
    await sql`delete from environments`.execute(trx);
    await sql`delete from projects`.execute(trx);
    await sql`delete from memberships`.execute(trx);
    await sql`delete from users`.execute(trx);
    await sql`delete from orgs`.execute(trx);
  });
};

const passwordHashOfOwner = async (): Promise<string> =>
  await database.db.system("test: read the owner's hash", async (trx) => {
    const { rows } = await sql<{ hash: string }>`
      select password_hash as hash from users where email = 'owner@micafox.test'`.execute(trx);
    return rows[0]?.hash ?? "";
  });

describe("ensureTestSeed", () => {
  it("seeds the organization Test with its owner, the project test, production and a key, all generated", async () => {
    await clear();

    const seed = await ensureTestSeed(database.db, { password: undefined, key: undefined });

    const found = await database.db.system("test: read the seed", async (trx) => {
      const { rows } = await sql<{ org: string; role: string; project: string; environment: string }>`
        select o.name as org, m.role, p.name as project, e.name as environment
        from orgs o join memberships m on m.org_id = o.id join users u on u.id = m.user_id and u.email = 'owner@micafox.test'
        join projects p on p.org_id = o.id join environments e on e.project_id = p.id`.execute(trx);
      return rows;
    });
    expect(found).toEqual([{ org: "Test", role: "owner", project: "test", environment: "production" }]);
    expect(seed.key).toMatch(/^mfx_pk_[\w-]{43}$/);
    expect(seed.password?.length).toBeGreaterThanOrEqual(12);
    expect(await createKeyLookup(database.db)(seed.key ?? "")).toEqual(seed.scope);
    const check = await createPasswordHasher().check(seed.password ?? "", await passwordHashOfOwner());
    expect(check.matches).toBe(true);
  });

  it("uses the password and key it is given, and does not hand them back", async () => {
    await clear();

    const seed = await ensureTestSeed(database.db, { password: GIVEN_PASSWORD, key: GIVEN_KEY });

    expect(seed.password).toBeUndefined();
    expect(seed.key).toBeUndefined();
    expect(await createKeyLookup(database.db)(GIVEN_KEY)).toEqual(seed.scope);
    expect((await createPasswordHasher().check(GIVEN_PASSWORD, await passwordHashOfOwner())).matches).toBe(true);
  });

  it("seeds only the secret it was not given", async () => {
    await clear();

    const seed = await ensureTestSeed(database.db, { password: GIVEN_PASSWORD, key: undefined });

    expect(seed.password).toBeUndefined();
    expect(seed.key).toMatch(/^mfx_pk_/);
  });

  it("reuses a database that holds the seed, with its ids and without new secrets", async () => {
    await clear();
    const first = await ensureTestSeed(database.db, { password: undefined, key: undefined });

    const second = await ensureTestSeed(database.db, { password: GIVEN_PASSWORD, key: GIVEN_KEY });

    expect(second).toEqual({ scope: first.scope, isReused: true });
    expect(await createKeyLookup(database.db)(GIVEN_KEY)).toBeUndefined();
  });

  it("refuses a database that holds an organization other than the seed", async () => {
    await clear();
    await database.db.system("test: add an organization", async (trx) => {
      await sql`insert into orgs (name) values ('Acme')`.execute(trx);
    });

    await expect(ensureTestSeed(database.db, { password: undefined, key: undefined })).rejects.toThrow(TestSeedError);
  });

  it("refuses a seed whose key was revoked, which no keyless connection could be counted on", async () => {
    await clear();
    await ensureTestSeed(database.db, { password: undefined, key: undefined });
    await database.db.system("test: revoke the key", async (trx) => {
      await sql`update credentials set revoked_at = now()`.execute(trx);
    });

    await expect(ensureTestSeed(database.db, { password: undefined, key: undefined })).rejects.toThrow(
      "The test seed has no active project key",
    );
  });

  it("leaves nothing behind when seeding fails halfway", async () => {
    await clear();
    await database.db.system("test: break credentials", async (trx) => {
      await sql`alter table credentials add constraint no_keys check (false) not valid`.execute(trx);
    });

    await expect(ensureTestSeed(database.db, { password: undefined, key: undefined })).rejects.toThrow(/no_keys/);

    await database.db.system("test: drop the break", async (trx) => {
      await sql`alter table credentials drop constraint no_keys`.execute(trx);
    });
    const { rows } = await database.db.system("test: count organizations", async (trx) => {
      return await sql<{ count: string }>`select count(*) as count from orgs`.execute(trx);
    });
    expect(rows[0]?.count).toBe("0");
  });
});
