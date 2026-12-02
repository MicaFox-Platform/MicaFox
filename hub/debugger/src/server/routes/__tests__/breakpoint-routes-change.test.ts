import { sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";

import { addBreakpoints } from "../../../../test/server/breakpoint-rows.js";
import { startDebuggerHub } from "../../../../test/server/debugger-hub.js";
import type { DebuggerHub, Reply } from "../../../../test/server/debugger-hub.js";

let started: DebuggerHub | undefined;

afterEach(async () => {
  await started?.stop();
  started = undefined;
});

const start = async (): Promise<DebuggerHub> => {
  started = await startDebuggerHub();
  return started;
};

const create = async (debuggerHub: DebuggerHub, body: Record<string, unknown> = {}): Promise<string> => {
  const reply = await debuggerHub.post("owner", `/environments/${debuggerHub.environmentId}/breakpoints`, {
    file: "src/a.ts",
    line: 1,
    ...body,
  });
  return String(reply.body.id);
};

const change = async (debuggerHub: DebuggerHub, id: string, body: Record<string, unknown>): Promise<Reply> =>
  await debuggerHub.patch("member", `/breakpoints/${id}`, body);

interface Generations {
  generation: number;
  placedGeneration: number;
}

const generationsOf = async (debuggerHub: DebuggerHub, id: string): Promise<Generations | undefined> => {
  const [row] = await debuggerHub.query(sql<Generations>`
    select generation, placed_generation as "placedGeneration" from debugger_breakpoints where id = ${id}`);
  return row;
};

const setHits = async (debuggerHub: DebuggerHub, id: string, hits: number): Promise<void> => {
  await debuggerHub.query(sql`update debugger_breakpoints set hits = ${hits} where id = ${id}`);
};

describe("PATCH /api/v1/debugger/breakpoints/{breakpointId}", () => {
  it("answers 409 conflict with the current breakpoint to a stale revision, and changes nothing", async () => {
    const debuggerHub = await start();
    const id = await create(debuggerHub);
    await change(debuggerHub, id, { line: 2 });
    debuggerHub.published.length = 0;

    const reply = await change(debuggerHub, id, { revision: 1, line: 3 });

    expect([reply.status, reply.body.current, debuggerHub.published]).toEqual([
      409,
      expect.objectContaining({ id, line: 2, revision: 2 }),
      [],
    ]);
  });

  it("applies a change with the current revision or with none, growing the revision each time", async () => {
    const debuggerHub = await start();
    const id = await create(debuggerHub);

    const withRevision = await change(debuggerHub, id, { revision: 1, line: 2 });
    const without = await change(debuggerHub, id, { service: "checkout" });

    expect([withRevision.body, without.body]).toEqual([
      expect.objectContaining({ line: 2, revision: 2 }),
      expect.objectContaining({ line: 2, service: "checkout", revision: 3 }),
    ]);
  });

  it.each([
    ["file", { file: "./src/b.ts" }],
    ["line", { line: 7 }],
    ["limits", { limits: { maxItems: 50 } }],
  ])("places the breakpoint anew on a change of %s", async (_field, body) => {
    const debuggerHub = await start();
    const id = await create(debuggerHub);

    await change(debuggerHub, id, body);

    expect(await generationsOf(debuggerHub, id)).toEqual({ generation: 2, placedGeneration: 2 });
  });

  it.each([
    ["the target", { service: "cart", labels: { region: "eu" } }],
    ["the hit limit", { hitLimit: 10 }],
    ["the expiry of a breakpoint whose time has not run out", { expiresInMs: 7_200_000 }],
    ["the enabled switch", { enabled: false }],
  ])("keeps the generation on a change of %s", async (_change, body) => {
    const debuggerHub = await start();
    const id = await create(debuggerHub);

    const reply = await change(debuggerHub, id, body);

    expect([reply.body.revision, await generationsOf(debuggerHub, id)]).toEqual([
      2,
      { generation: 1, placedGeneration: 1 },
    ]);
  });

  it("gives an expired breakpoint a new generation when it is extended, and makes it active", async () => {
    const debuggerHub = await start();
    const id = await create(debuggerHub, { expiresInMs: 60_000 });
    debuggerHub.advance(61_000);

    const reply = await change(debuggerHub, id, { expiresInMs: 600_000 });

    expect([reply.body.state, await generationsOf(debuggerHub, id)]).toEqual([
      "active",
      { generation: 2, placedGeneration: 1 },
    ]);
  });

  it("gives a disabled breakpoint whose time ran out a new generation when it is enabled", async () => {
    const debuggerHub = await start();
    const id = await create(debuggerHub, { expiresInMs: 60_000 });
    await change(debuggerHub, id, { enabled: false });
    debuggerHub.advance(61_000);

    const reply = await change(debuggerHub, id, { enabled: true });

    expect([reply.body.state, await generationsOf(debuggerHub, id)]).toEqual([
      "expired",
      { generation: 2, placedGeneration: 1 },
    ]);
  });

  it("makes a breakpoint done by lowering its hit limit to its hits, and active again by raising it", async () => {
    const debuggerHub = await start();
    const id = await create(debuggerHub);
    await setHits(debuggerHub, id, 5);

    const lowered = await change(debuggerHub, id, { hitLimit: 5 });
    const raised = await change(debuggerHub, id, { hitLimit: 6 });

    expect([lowered.body.state, raised.body.state, await generationsOf(debuggerHub, id)]).toEqual([
      "done",
      "active",
      { generation: 1, placedGeneration: 1 },
    ]);
  });

  it.each([
    ["an empty body", {}],
    ["a body with only the revision", { revision: 1 }],
    ["a file that is only /", { file: "/" }],
  ])("answers 400 validation to %s", async (_case, body) => {
    const debuggerHub = await start();
    const id = await create(debuggerHub);

    const reply = await change(debuggerHub, id, body);

    expect([reply.status, reply.body.type]).toEqual([400, "urn:micafox:problem:validation"]);
  });

  it("answers a body that changes nothing with the breakpoint as it is, and publishes nothing", async () => {
    const debuggerHub = await start();
    const id = await create(debuggerHub, { labels: { region: "eu", tier: "web" } });
    debuggerHub.published.length = 0;
    debuggerHub.resends.length = 0;

    const reply = await change(debuggerHub, id, { enabled: true, line: 1, labels: { tier: "web", region: "eu" } });

    expect([reply.status, reply.body.revision, debuggerHub.published, debuggerHub.resends]).toEqual([200, 1, [], []]);
  });

  it("publishes debugger.breakpoint.changed and resends the environment's state after a change", async () => {
    const debuggerHub = await start();
    const id = await create(debuggerHub);
    debuggerHub.published.length = 0;
    debuggerHub.resends.length = 0;

    await change(debuggerHub, id, { enabled: false });

    expect([debuggerHub.published.map((event) => [event.type, event.data]), debuggerHub.resends]).toEqual([
      [["debugger.breakpoint.changed", { breakpointId: id, environmentId: debuggerHub.environmentId }]],
      [[debuggerHub.environmentId, "debugger"]],
    ]);
  });

  it("answers 404 to a member of another organization and leaves the breakpoint as it is", async () => {
    const debuggerHub = await start();
    const id = await create(debuggerHub);

    const reply = await debuggerHub.patch("stranger", `/breakpoints/${id}`, { line: 9 });
    const mine = await debuggerHub.get("owner", `/breakpoints/${id}`);

    expect([reply.status, mine.body.line]).toEqual([404, 1]);
  });
});

describe("PATCH /api/v1/debugger/breakpoints/{breakpointId} at the active cap", () => {
  // An environment with 99 active breakpoints besides the one a test changes
  const startAtCap = async (body: Record<string, unknown> = {}): Promise<{ debuggerHub: DebuggerHub; id: string }> => {
    const debuggerHub = await start();
    const id = await create(debuggerHub, body);
    await addBreakpoints(debuggerHub, { count: 99 });
    return { debuggerHub, id };
  };

  it("answers 409 conflict to enabling a disabled breakpoint when 100 others are active", async () => {
    const { debuggerHub, id } = await startAtCap();
    await change(debuggerHub, id, { enabled: false });
    await addBreakpoints(debuggerHub, { count: 1 });

    const reply = await change(debuggerHub, id, { enabled: true });

    expect([reply.status, reply.body.type]).toEqual([409, "urn:micafox:problem:conflict"]);
  });

  it("answers 409 conflict to extending an expired breakpoint when 100 others are active", async () => {
    const { debuggerHub, id } = await startAtCap({ expiresInMs: 60_000 });
    debuggerHub.advance(61_000);
    await addBreakpoints(debuggerHub, { count: 1 });

    const reply = await change(debuggerHub, id, { expiresInMs: 600_000 });

    expect(reply.status).toBe(409);
  });

  it("answers 409 conflict to raising the hit limit of a done breakpoint when 100 others are active", async () => {
    const { debuggerHub, id } = await startAtCap({ hitLimit: 2 });
    await setHits(debuggerHub, id, 2);
    await addBreakpoints(debuggerHub, { count: 1 });

    const reply = await change(debuggerHub, id, { hitLimit: 3 });

    expect(reply.status).toBe(409);
  });

  it("lets a change that does not make a breakpoint active pass at the cap", async () => {
    const { debuggerHub, id } = await startAtCap({ hitLimit: 2 });
    await setHits(debuggerHub, id, 2);
    await addBreakpoints(debuggerHub, { count: 1 });

    const replies = [
      await change(debuggerHub, id, { enabled: false }),
      await change(debuggerHub, id, { hitLimit: 5 }),
      await change(debuggerHub, id, { service: "cart" }),
    ];

    expect(replies.map((reply) => [reply.status, reply.body.state])).toEqual([
      [200, "disabled"],
      [200, "disabled"],
      [200, "disabled"],
    ]);
  });

  it("keeps an active breakpoint's change within the cap, as it takes no new place", async () => {
    const { debuggerHub, id } = await startAtCap();

    const reply = await change(debuggerHub, id, { line: 2 });

    expect(reply.status).toBe(200);
  });

  it("answers 200 to one and 409 to the other of two enables for the last place", async () => {
    const debuggerHub = await start();
    const first = await create(debuggerHub);
    const second = await create(debuggerHub);
    await change(debuggerHub, first, { enabled: false });
    await change(debuggerHub, second, { enabled: false });
    await addBreakpoints(debuggerHub, { count: 99 });

    const replies = await Promise.all([
      change(debuggerHub, first, { enabled: true }),
      change(debuggerHub, second, { enabled: true }),
    ]);

    expect(replies.map((reply) => reply.status).sort()).toEqual([200, 409]);
  });
});
