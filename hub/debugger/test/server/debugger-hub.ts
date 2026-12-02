import { createHub } from "@micafox/hub-core";
import type { Feature, FeatureAccess, FeatureEvent, Hub, HubOptions } from "@micafox/hub-core";
import { sql } from "kysely";
import type { QueryResult, RawBuilder, Transaction } from "kysely";
import { Writable } from "node:stream";
import { inject } from "vitest";

import { debuggerFeature } from "../../src/server/index.js";

/** Who the tests act as: the seeded owner and a member of the seeded organization, and the owner of another one. */
export type UserName = "owner" | "member" | "stranger";

/** What a test reads of a response. */
export interface Reply {
  status: number;
  body: Record<string, unknown>;
}

/** An event the debugger published, with the organization it published it in. */
export interface Published extends FeatureEvent {
  orgId: string;
}

/** A hub in test mode that runs the debugger, with what a test needs to drive it and look inside. */
export interface DebuggerHub {
  hub: Hub;
  /** The seeded organization and its environment, and another organization and its environment. */
  orgId: string;
  environmentId: string;
  strangerOrgId: string;
  strangerEnvironmentId: string;
  users: Record<UserName, string>;
  /** What the debugger published and the `sdk.resend` calls it made, in order. */
  published: Published[];
  resends: Array<[string, string]>;
  /** The hub's clock, and moving it on by `ms`; its timers keep real time. */
  now: () => number;
  advance: (ms: number) => void;
  /** Requests under `/api/v1/debugger`, as `as`, with a JSON body. */
  get: (as: UserName, path: string) => Promise<Reply>;
  post: (as: UserName, path: string, body: unknown) => Promise<Reply>;
  patch: (as: UserName, path: string, body: unknown) => Promise<Reply>;
  delete: (as: UserName, path: string) => Promise<Reply>;
  /** Runs SQL over every organization's rows, as a check or to set what no route sets, such as `hits`. */
  query: <T>(query: RawBuilder<T>) => Promise<T[]>;
  stop: () => Promise<void>;
}

interface Seeded {
  orgId: string;
  environmentId: string;
  strangerOrgId: string;
  strangerEnvironmentId: string;
  users: Record<UserName, string>;
}

const ACTOR_HEADER = "x-test-user";
// Test mode with a free port, on PGlite in memory
const TEST_MODE_LINES = [
  "MICAFOX_TEST_MODE=true",
  "MICAFOX_DATABASE_URL=pglite:memory",
  "MICAFOX_HOST=127.0.0.1",
  "MICAFOX_PORT=0",
];

const envOf = (lines: readonly string[]): Record<string, string> =>
  Object.fromEntries(lines.map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)]));

// The debugger as the hub runs it, with what it asks of the hub recorded on the way through
const recordedFeature = (record: Pick<DebuggerHub, "published" | "resends">): Feature => ({
  ...debuggerFeature,
  server: async (app, access) => {
    const recording: FeatureAccess = {
      ...access,
      publish: (context, event) => {
        access.publish(context, event);
        record.published.push({ ...event, orgId: context.membership.orgId });
      },
      sdk: {
        resend: async (environmentId, module) => {
          record.resends.push([environmentId, module]);
          await access.sdk.resend(environmentId, module);
        },
      },
    };
    await debuggerFeature.server(app, recording);
  },
});

// A log that is thrown away; the hub's lines are not what these tests check
const discard = (): Writable =>
  new Writable({
    write(_chunk, _encoding, done) {
      done();
    },
  });

const idOf = (result: QueryResult<{ id: string }>): string => {
  const [row] = result.rows;
  if (row === undefined) {
    throw new Error("The test seed has no row to read an id from");
  }
  return row.id;
};

const insertUser = async (trx: Transaction<unknown>, user: { email: string; name: string }): Promise<string> =>
  idOf(
    await sql<{ id: string }>`insert into users (email, name, password_hash)
      values (${user.email}, ${user.name}, 'x') returning id`.execute(trx),
  );

// Another organization with its owner and its environment
const addStranger = async (
  trx: Transaction<unknown>,
): Promise<{ userId: string; orgId: string; environmentId: string }> => {
  const userId = await insertUser(trx, { email: "stranger@example.com", name: "Sam" });
  const orgId = idOf(await sql<{ id: string }>`insert into orgs (name) values ('Globex') returning id`.execute(trx));
  await sql`insert into memberships (user_id, org_id, role) values (${userId}, ${orgId}, 'owner')`.execute(trx);
  const projectId = idOf(
    await sql<{ id: string }>`insert into projects (org_id, name) values (${orgId}, 'shop') returning id`.execute(trx),
  );
  const environmentId = idOf(
    await sql<{ id: string }>`insert into environments (org_id, project_id, name)
      values (${orgId}, ${projectId}, 'production') returning id`.execute(trx),
  );
  return { userId, orgId, environmentId };
};

// The seeded organization and environment, a member of it, and another organization
const seed = async (hub: Hub): Promise<Seeded> =>
  await hub.db.system("test: add the people", async (trx) => {
    const { rows } = await sql<{ orgId: string; environmentId: string }>`
      select org_id as "orgId", id as "environmentId" from environments limit 1
    `.execute(trx);
    const scope = rows[0] ?? { orgId: "", environmentId: "" };
    const ownerId = idOf(
      await sql<{ id: string }>`select id from users where email = 'owner@micafox.test'`.execute(trx),
    );
    const memberId = await insertUser(trx, { email: "member@micafox.test", name: "Mia" });
    await sql`insert into memberships (user_id, org_id, role) values (${memberId}, ${scope.orgId}, 'member')`.execute(
      trx,
    );
    const stranger = await addStranger(trx);
    return {
      ...scope,
      strangerOrgId: stranger.orgId,
      strangerEnvironmentId: stranger.environmentId,
      users: { owner: ownerId, member: memberId, stranger: stranger.userId },
    };
  });

const isUserName = (value: unknown): value is UserName =>
  value === "owner" || value === "member" || value === "stranger";

const actorResolverOf =
  (state: { seeded?: Seeded }): NonNullable<HubOptions["actorResolver"]> =>
  async (request) => {
    const { seeded } = state;
    const name = request.headers[ACTOR_HEADER];
    if (seeded === undefined || !isUserName(name)) {
      await Promise.resolve(undefined);
      return;
    }
    const memberships = {
      owner: [{ orgId: seeded.orgId, role: "owner" }],
      member: [{ orgId: seeded.orgId, role: "member" }],
      stranger: [{ orgId: seeded.strangerOrgId, role: "owner" }],
    } as const;
    return await Promise.resolve({ userId: seeded.users[name], memberships: memberships[name] });
  };

const createSend =
  (url: string) =>
  async (as: UserName, request: { method: string; path: string; body?: unknown }): Promise<Reply> => {
    const response = await fetch(`${url}/api/v1/debugger${request.path}`, {
      method: request.method,
      headers: {
        [ACTOR_HEADER]: as,
        origin: url,
        ...(request.body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(request.body === undefined ? {} : { body: JSON.stringify(request.body) }),
    });
    const text = await response.text();
    return { status: response.status, body: text === "" ? {} : (JSON.parse(text) as Record<string, unknown>) };
  };

/** Starts a hub in test mode with the debugger, on PGlite in memory from the migrated seed. */
export const startDebuggerHub = async (): Promise<DebuggerHub> => {
  const clock = { offsetMs: 0 };
  const state: { seeded?: Seeded } = {};
  const record: Pick<DebuggerHub, "published" | "resends"> = { published: [], resends: [] };
  const hub = createHub({
    env: envOf(TEST_MODE_LINES),
    version: "0.0.0",
    build: "basic-hub",
    features: [recordedFeature(record)],
    pgliteSeed: inject("pgliteSeed"),
    logStream: discard(),
    actorResolver: actorResolverOf(state),
    clock: { now: () => Date.now() + clock.offsetMs, setTimeout, clearTimeout },
  });
  const running = await hub.start();
  await running.ready;
  const seeded = await seed(hub);
  state.seeded = seeded;
  const send = createSend(running.url);
  return {
    hub,
    orgId: seeded.orgId,
    environmentId: seeded.environmentId,
    strangerOrgId: seeded.strangerOrgId,
    strangerEnvironmentId: seeded.strangerEnvironmentId,
    users: seeded.users,
    ...record,
    now: () => Date.now() + clock.offsetMs,
    advance: (ms) => {
      clock.offsetMs += ms;
    },
    get: async (as, path) => await send(as, { method: "GET", path }),
    post: async (as, path, body) => await send(as, { method: "POST", path, body }),
    patch: async (as, path, body) => await send(as, { method: "PATCH", path, body }),
    delete: async (as, path) => await send(as, { method: "DELETE", path }),
    query: async (query) => await hub.db.system("test: query", async (trx) => (await query.execute(trx)).rows),
    stop: async () => {
      await hub.stop();
    },
  };
};
