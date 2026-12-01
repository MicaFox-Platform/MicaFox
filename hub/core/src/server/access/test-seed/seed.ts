import { randomUUID } from "node:crypto";

import type { Database } from "../../db/index.js";
import { globalTables } from "../global-tables/index.js";
import { DISPLAY_PREFIX_LENGTH, insertKey, KEY_PREFIX, listActiveKeys } from "../keys/index.js";
import type { KeyScope } from "../keys/index.js";
import { createPasswordHasher } from "../password/index.js";
import { insertProject, listEnvironments, listProjects } from "../tenancy/index.js";
import { createToken, hashToken } from "../tokens/index.js";

const ORG_NAME = "Test";
const OWNER_EMAIL = "owner@micafox.test";
const OWNER_NAME = "Test owner";
const PROJECT_NAME = "test";
const ENVIRONMENT_NAME = "production";
const KEY_NAME = "test";

/** The seeded organization of a test-mode hub, and what a test needs to use it. */
export interface TestSeed {
  /** Where the seeded key leads; SDK connections without a key join it. */
  scope: KeyScope;
  /** Whether an earlier start made the seed, which this start used as it is, with the password and key it has. */
  isReused: boolean;
  /** The owner's password, only when this start made it up. */
  password?: string;
  /** The project key, only when this start made it up. */
  key?: string;
}

/** What `MICAFOX_TEST_PASSWORD` and `MICAFOX_TEST_PROJECT_KEY` gave. */
export interface TestSeedGiven {
  password: string | undefined;
  key: string | undefined;
}

/** The database holds something that is not the test seed, so test mode would mix its data with it. */
export class TestSeedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TestSeedError";
  }
}

const only = <Item>(items: readonly Item[], what: string): Item => {
  const [item] = items;
  if (item === undefined) {
    throw new TestSeedError(`The test seed has no ${what}`);
  }
  return item;
};

// Everything in one transaction scoped to the new organization, so a start that fails halfway leaves nothing behind
const insertSeed = async (
  db: Database,
  orgId: string,
  secrets: { passwordHash: string; key: string },
): Promise<KeyScope> =>
  await db.forOrg(orgId, async (trx) => {
    const global = globalTables(trx);
    await global.insertInto("orgs").values({ id: orgId, name: ORG_NAME }).execute();
    const owner = await global
      .insertInto("users")
      .values({ email: OWNER_EMAIL, name: OWNER_NAME, passwordHash: secrets.passwordHash })
      .returning("id")
      .executeTakeFirstOrThrow();
    await global.insertInto("memberships").values({ userId: owner.id, orgId, role: "owner" }).execute();
    const project = await insertProject(trx, orgId, PROJECT_NAME);
    const environment = only((await listEnvironments(trx, project.id, {})).items, "production environment");
    const prefix = secrets.key.slice(0, DISPLAY_PREFIX_LENGTH);
    const key = await insertKey(trx, {
      environment: { id: environment.id, orgId, projectId: project.id },
      name: KEY_NAME,
      tokenHash: hashToken(secrets.key),
      displayPrefix: prefix,
      createdBy: owner.id,
    });
    return { keyId: key.id, prefix, orgId, projectId: project.id, environmentId: environment.id };
  });

// The seed an earlier start made: the project `test`, its `production` environment and the oldest active key of it
const findSeed = async (db: Database, orgId: string): Promise<KeyScope> =>
  await db.forOrg(orgId, async (trx) => {
    const projects = await listProjects(trx, {});
    const project = only(
      projects.items.filter((item) => item.name === PROJECT_NAME),
      "project test",
    );
    const environments = await listEnvironments(trx, project.id, {});
    const environment = only(
      environments.items.filter((item) => item.name === ENVIRONMENT_NAME),
      "production environment",
    );
    const keys = await listActiveKeys(trx, { id: environment.id, orgId, projectId: project.id });
    const key = only(keys, "active project key");
    return { keyId: key.id, prefix: key.prefix, orgId, projectId: project.id, environmentId: environment.id };
  });

// The id of the organization `Test` when it is the only one, nothing when the database is empty
const findOrg = async (db: Database): Promise<string | undefined> => {
  const orgs = await globalTables(db.global)
    .selectFrom("orgs")
    .select(["id", "name"])
    .orderBy("createdAt")
    .orderBy("id")
    .limit(2)
    .execute();
  const [first, second] = orgs;
  if (first === undefined) {
    return undefined;
  }
  if (second !== undefined || first.name !== ORG_NAME) {
    throw new TestSeedError("The database holds organizations that are not the test seed");
  }
  return first.id;
};

/**
 * Makes sure the database holds the test seed and answers it: on an empty database it creates the organization
 * `Test`, its owner, the project `test` with `production` and a project key; a database that already holds that seed,
 * such as a folder an earlier start filled, is used as it is. Any other organization is a `TestSeedError`.
 */
export const ensureTestSeed = async (db: Database, given: TestSeedGiven): Promise<TestSeed> => {
  const existing = await findOrg(db);
  if (existing !== undefined) {
    return { scope: await findSeed(db, existing), isReused: true };
  }
  const password = given.password ?? createToken();
  const key = given.key ?? createToken(KEY_PREFIX);
  const passwordHash = await createPasswordHasher().hash(password);
  const scope = await insertSeed(db, randomUUID(), { passwordHash, key });
  return {
    scope,
    isReused: false,
    ...(given.password === undefined ? { password } : {}),
    ...(given.key === undefined ? { key } : {}),
  };
};
