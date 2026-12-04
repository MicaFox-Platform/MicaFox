import { sql } from "kysely";
import { afterEach, describe, expect, inject, it } from "vitest";

import { emptyFeature } from "../../../../test/feature/fixtures.js";
import { envOf, TEST_MODE_LINES } from "../../../../test/server/env.js";
import { captureLog } from "../../../../test/server/log-capture.js";
import type { ProtocolAccess } from "../../feature/index.js";
import { createHub } from "../index.js";
import type { Hub } from "../index.js";

const hubs: Hub[] = [];

afterEach(async () => {
  await Promise.all(hubs.splice(0).map(async (hub) => await hub.stop()));
});

// A hub whose feature serves a module that notes what the hub gives it and when it is stopped, and that queues a
// project for `target.orgId` as it stops
const startHub = async (events: string[], kept: ProtocolAccess[], target: { orgId: string }): Promise<Hub> => {
  const hub = createHub({
    env: envOf(TEST_MODE_LINES),
    version: "1.2.3",
    build: "basic-hub",
    features: [
      emptyFeature("debugger", {
        protocol: {
          module: "debugger",
          create: (access) => {
            events.push("created");
            kept.push(access);
            return {
              state: async () => await Promise.resolve([]),
              onMessage: async () => {
                await Promise.resolve();
              },
              stop: async () => {
                events.push("stopped");
                access.writer.insert("projects", target.orgId, { name: "queued while stopping" });
                await Promise.resolve();
              },
            };
          },
        },
      }),
    ],
    pgliteSeed: inject("pgliteSeed"),
    logStream: captureLog().stream,
  });
  hubs.push(hub);
  const running = await hub.start();
  await running.ready;
  target.orgId = await hub.db.system("test: find the seeded organization", async (trx) => {
    const { rows } = await sql<{ id: string }>`select id from orgs limit 1`.execute(trx);
    return rows[0]?.id ?? "";
  });
  return hub;
};

describe("a feature's protocol module in a running hub", () => {
  it("is created once, when the hub is built, with the hub's clock and database scope", async () => {
    const events: string[] = [];
    const kept: ProtocolAccess[] = [];

    await startHub(events, kept, { orgId: "" });

    expect(events).toEqual(["created"]);
    expect(Math.abs((kept[0]?.now() ?? 0) - Date.now())).toBeLessThan(5000);
  });

  it("is stopped with the hub, before the write queue is written, so what it queues is not lost", async () => {
    const events: string[] = [];
    const hub = await startHub(events, [], { orgId: "" });

    await hub.stop();

    expect(events).toEqual(["created", "stopped"]);
    expect(hub.db.writer.stats()).toMatchObject({ writtenRows: 1, droppedRows: { stopped: 0 } });
  });
});
