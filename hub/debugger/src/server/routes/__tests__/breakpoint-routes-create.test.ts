import { sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";

import { addBreakpoints } from "../../../../test/server/breakpoint-rows.js";
import { startDebuggerHub } from "../../../../test/server/debugger-hub.js";
import type { DebuggerHub } from "../../../../test/server/debugger-hub.js";

let started: DebuggerHub | undefined;

afterEach(async () => {
  await started?.stop();
  started = undefined;
});

const start = async (): Promise<DebuggerHub> => {
  started = await startDebuggerHub();
  return started;
};

const breakpointsOf = (environmentId: string): string => `/environments/${environmentId}/breakpoints`;

describe("POST /api/v1/debugger/environments/{environmentId}/breakpoints", () => {
  it("answers 201 with an active breakpoint of the member at generation 1", async () => {
    const debuggerHub = await start();

    const reply = await debuggerHub.post("member", breakpointsOf(debuggerHub.environmentId), {
      file: "src/orders/checkout.ts",
      line: 42,
      service: "checkout",
      labels: { region: "eu" },
      limits: { maxDepth: 2 },
      hitLimit: 5,
      expiresInMs: 600_000,
    });
    const rows = await debuggerHub.query(sql<{ generation: number; placedGeneration: number }>`
      select generation, placed_generation as "placedGeneration" from debugger_breakpoints`);

    expect([reply.status, reply.body, rows]).toEqual([
      201,
      {
        id: expect.any(String) as unknown,
        environmentId: debuggerHub.environmentId,
        file: "src/orders/checkout.ts",
        line: 42,
        service: "checkout",
        labels: { region: "eu" },
        limits: { maxDepth: 2 },
        hitLimit: 5,
        hits: 0,
        dropped: 0,
        expiresAt: expect.any(String) as unknown,
        enabled: true,
        state: "active",
        revision: 1,
        createdBy: { id: debuggerHub.users.member, name: "Mia" },
        createdAt: expect.any(String) as unknown,
        updatedAt: expect.any(String) as unknown,
        instances: { active: 0, error: 0, pending: 0, rateLimited: 0, expired: 0, unknown: 0, noAnswer: 0 },
      },
      [{ generation: 1, placedGeneration: 1 }],
    ]);
  });

  it("targets every instance for an hour with a hit limit of 100 when the body says nothing of them", async () => {
    const debuggerHub = await start();
    const before = debuggerHub.now();

    const { body } = await debuggerHub.post("owner", breakpointsOf(debuggerHub.environmentId), {
      file: "src/a.ts",
      line: 1,
    });

    expect(body).toMatchObject({ service: null, labels: {}, limits: {}, hitLimit: 100 });
    expect(Date.parse(String(body.expiresAt)) - before).toBeGreaterThanOrEqual(3_600_000);
    expect(Date.parse(String(body.expiresAt)) - before).toBeLessThan(3_610_000);
  });

  it.each([
    ["./src/a.ts", "src/a.ts"],
    ["/src/a.ts", "src/a.ts"],
    ["././/src/a.ts", "src/a.ts"],
  ])("keeps %s as %s", async (file, kept) => {
    const debuggerHub = await start();

    const { body } = await debuggerHub.post("owner", breakpointsOf(debuggerHub.environmentId), { file, line: 1 });

    expect(body.file).toBe(kept);
  });

  it.each([
    ["a file that is only ./", { file: "./", line: 1 }],
    ["a file over 1024 characters", { file: `src/${"a".repeat(1021)}`, line: 1 }],
    ["a file with NUL", { file: "src/a\u0000.ts", line: 1 }],
    ["line 0", { file: "src/a.ts", line: 0 }],
    [
      "33 labels",
      {
        file: "src/a.ts",
        line: 1,
        labels: Object.fromEntries([...Array(33).keys()].map((n) => [`k${String(n)}`, "v"])),
      },
    ],
    ["hit limit 0", { file: "src/a.ts", line: 1, hitLimit: 0 }],
    ["hit limit 1001", { file: "src/a.ts", line: 1, hitLimit: 1001 }],
    ["an expiry under a minute", { file: "src/a.ts", line: 1, expiresInMs: 59_999 }],
    ["an expiry over 24 h", { file: "src/a.ts", line: 1, expiresInMs: 86_400_001 }],
    ["a capture limit over the SDK's cap", { file: "src/a.ts", line: 1, limits: { maxDepth: 6 } }],
  ])("answers 400 validation to %s and writes nothing", async (_case, body) => {
    const debuggerHub = await start();

    const reply = await debuggerHub.post("owner", breakpointsOf(debuggerHub.environmentId), body);
    const rows = await debuggerHub.query(sql`select id from debugger_breakpoints`);

    expect([reply.status, reply.body.type, rows]).toEqual([400, "urn:micafox:problem:validation", []]);
  });

  it("answers 409 conflict when the environment already has 100 active breakpoints", async () => {
    const debuggerHub = await start();
    await addBreakpoints(debuggerHub, { count: 100 });

    const reply = await debuggerHub.post("owner", breakpointsOf(debuggerHub.environmentId), {
      file: "src/a.ts",
      line: 1,
    });

    expect([reply.status, reply.body.type, debuggerHub.published]).toEqual([409, "urn:micafox:problem:conflict", []]);
  });

  it("counts only the active breakpoints toward the cap", async () => {
    const debuggerHub = await start();
    await addBreakpoints(debuggerHub, { count: 98 });
    await addBreakpoints(debuggerHub, { count: 1, enabled: false });
    await addBreakpoints(debuggerHub, { count: 1, expiresInMs: -1000 });
    await addBreakpoints(debuggerHub, { count: 5, environmentId: debuggerHub.strangerEnvironmentId });

    const reply = await debuggerHub.post("owner", breakpointsOf(debuggerHub.environmentId), {
      file: "src/a.ts",
      line: 1,
    });

    expect(reply.status).toBe(201);
  });

  it("answers 201 to one and 409 to the other of two requests for the last place", async () => {
    const debuggerHub = await start();
    await addBreakpoints(debuggerHub, { count: 99 });
    const create = async (): Promise<number> =>
      (await debuggerHub.post("owner", breakpointsOf(debuggerHub.environmentId), { file: "src/a.ts", line: 1 })).status;

    const statuses = await Promise.all([create(), create()]);

    expect(statuses.sort()).toEqual([201, 409]);
  });

  it("publishes debugger.breakpoint.changed and resends the environment's debugger state", async () => {
    const debuggerHub = await start();

    const { body } = await debuggerHub.post("owner", breakpointsOf(debuggerHub.environmentId), {
      file: "src/a.ts",
      line: 1,
    });

    expect([debuggerHub.published, debuggerHub.resends]).toEqual([
      [
        {
          type: "debugger.breakpoint.changed",
          orgId: expect.any(String) as unknown,
          environmentId: debuggerHub.environmentId,
          data: { breakpointId: body.id, environmentId: debuggerHub.environmentId },
        },
      ],
      [[debuggerHub.environmentId, "debugger"]],
    ]);
  });

  it("answers 404 for another organization's environment and writes nothing", async () => {
    const debuggerHub = await start();

    const reply = await debuggerHub.post("member", breakpointsOf(debuggerHub.strangerEnvironmentId), {
      file: "src/a.ts",
      line: 1,
    });
    const rows = await debuggerHub.query(sql`select id from debugger_breakpoints`);

    expect([reply.status, rows, debuggerHub.resends]).toEqual([404, [], []]);
  });
});
