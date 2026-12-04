import { sql } from "kysely";
import { Type } from "typebox";
import { afterEach, describe, expect, it } from "vitest";

import { ACTORS, openTenancyApp } from "../../../../test/access/tenancy-app.js";
import type { TenancyApp } from "../../../../test/access/tenancy-app.js";
import { ORG_A, ORG_B } from "../../../../test/db/test-database.js";
import { emptyFeature } from "../../../../test/feature/fixtures.js";
import type { HubEvent } from "../../events/index.js";
import type { FeatureRoutes } from "../contract.js";

let tenancy: TenancyApp | undefined;

afterEach(async () => {
  await tenancy?.close();
  tenancy = undefined;
});

const ENVIRONMENT_ID = "e0000000-0000-4000-8000-000000000001";

// Publishes the event type the request names, in organization A
const publishRoutes: FeatureRoutes = (app, access) => {
  app.post("/change", { schema: { body: Type.Object({ type: Type.String() }) } }, async (request) => {
    const context = await access.inOrganization(request, ORG_A);
    access.publish(context, { type: request.body.type, environmentId: ENVIRONMENT_ID, data: { noteId: "n1" } });
    return { done: true };
  });
};

// Reads the names of the users the query lists, in organization A
const namesRoutes: FeatureRoutes = (app, access) => {
  app.get("/names", { schema: { querystring: Type.Object({ ids: Type.String() }) } }, async (request) => {
    const context = await access.inOrganization(request, ORG_A);
    const names = await context.forOrg(
      async (db) => await access.memberNames(db, context, request.query.ids.split(",")),
    );
    return Object.fromEntries(names);
  });
};

const openWithEvents = async (routes: FeatureRoutes): Promise<{ app: TenancyApp; published: HubEvent[] }> => {
  tenancy = await openTenancyApp({ features: [emptyFeature("notes", { server: routes })] });
  const published: HubEvent[] = [];
  tenancy.events.bus.subscribe((event) => published.push(event));
  return { app: tenancy, published };
};

const addUser = async (app: TenancyApp, user: { id: string; name: string; orgId: string }): Promise<void> => {
  await app.test.db.system("test: add a user", async (trx) => {
    await sql`insert into users (id, email, name, password_hash)
      values (${user.id}, ${`${user.id}@example.com`}, ${user.name}, 'x')`.execute(trx);
    await sql`insert into memberships (user_id, org_id, role) values (${user.id}, ${user.orgId}, 'member')`.execute(
      trx,
    );
  });
};

describe("a feature's access", () => {
  it("publishes the feature's event in the context's organization, as its actor", async () => {
    const { app, published } = await openWithEvents(publishRoutes);

    await app.post("memberA", "/api/v1/notes/change", { type: "notes.note.changed" });

    expect(published).toEqual([
      {
        type: "notes.note.changed",
        orgId: ORG_A,
        environmentId: ENVIRONMENT_ID,
        actor: { userId: ACTORS.memberA.userId },
        data: { noteId: "n1" },
      },
    ]);
  });

  it("refuses an event of another feature and publishes nothing", async () => {
    const { app, published } = await openWithEvents(publishRoutes);

    const replies = [
      await app.post("memberA", "/api/v1/notes/change", { type: "project.created" }),
      await app.post("memberA", "/api/v1/notes/change", { type: "notesx.note.changed" }),
    ];

    expect([replies.map((reply) => reply.status), published]).toEqual([[500, 500], []]);
  });

  it("reads the names of the organization's members only", async () => {
    tenancy = await openTenancyApp({ features: [emptyFeature("notes", { server: namesRoutes })] });
    await addUser(tenancy, { id: ACTORS.memberA.userId, name: "Ann", orgId: ORG_A });
    await addUser(tenancy, { id: ACTORS.ownerB.userId, name: "Bob", orgId: ORG_B });

    const reply = await tenancy.get(
      "memberA",
      `/api/v1/notes/names?ids=${ACTORS.memberA.userId},${ACTORS.ownerB.userId},${ACTORS.memberA.userId}`,
    );

    expect(reply.body).toEqual({ [ACTORS.memberA.userId]: "Ann" });
  });

  it("gives a feature's routes the api of its own protocol module, and nothing for a feature without one", async () => {
    const apiRoutes: FeatureRoutes = (app, access) => {
      app.get("/api", () => ({ api: access.protocolApi ?? null }));
    };
    tenancy = await openTenancyApp({
      features: [emptyFeature("notes", { server: apiRoutes }), emptyFeature("tags", { server: apiRoutes })],
      protocolApis: new Map([["notes", { summarize: "yes" }]]),
    });

    const notes = await tenancy.get("memberA", "/api/v1/notes/api");
    const tags = await tenancy.get("memberA", "/api/v1/tags/api");

    expect([notes.body, tags.body]).toEqual([{ api: { summarize: "yes" } }, { api: null }]);
  });
});
