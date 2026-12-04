import { sql } from "kysely";
import { describe, expect, it } from "vitest";

import { openSharedDebuggerHub } from "../../../../test/server/debugger-hub.js";
import type { DebuggerHub } from "../../../../test/server/debugger-hub.js";
import { bumpGeneration, listForCache } from "../queries.js";

const create = async (debuggerHub: DebuggerHub, file: string): Promise<string> => {
  const reply = await debuggerHub.post("owner", `/environments/${debuggerHub.environmentId}/breakpoints`, {
    file,
    line: 1,
  });
  return String(reply.body.id);
};

describe("listForCache", () => {
  it("lists the environment's breakpoints that expire after the given time, with their counters", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const recent = await create(debuggerHub, "src/recent.ts");
    const stale = await create(debuggerHub, "src/stale.ts");
    await debuggerHub.query(sql`update debugger_breakpoints set hits = 7, dropped = 3 where id = ${recent}`);
    await debuggerHub.query(sql`update debugger_breakpoints set expires_at = now() - interval '2 days'
      where id = ${stale}`);

    const rows = await debuggerHub.hub.db.system(
      "test: list for the cache",
      async (trx) =>
        await listForCache(trx, {
          environmentId: debuggerHub.environmentId,
          expiresAfter: new Date(Date.now() - 86_400_000),
        }),
    );

    expect(rows.map((row) => [row.id, row.hits, row.dropped])).toEqual([[recent, 7, 3]]);
  });

  it("lists no breakpoint of another environment", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    await create(debuggerHub, "src/a.ts");

    const rows = await debuggerHub.hub.db.system(
      "test: list another environment",
      async (trx) =>
        await listForCache(trx, { environmentId: debuggerHub.strangerEnvironmentId, expiresAfter: new Date(0) }),
    );

    expect(rows).toEqual([]);
  });
});

describe("bumpGeneration", () => {
  const bump = async (
    debuggerHub: DebuggerHub,
    breakpointId: string,
    overrides: { generation?: number; minLeftMs?: number } = {},
  ): Promise<{ generation: number; revision: number; placedGeneration: number } | undefined> =>
    await debuggerHub.hub.db.system("test: bump", async (trx) => {
      const row = await bumpGeneration(trx, {
        breakpointId,
        generation: overrides.generation ?? 1,
        nowMs: Date.now(),
        minLeftMs: overrides.minLeftMs ?? 5000,
      });
      return row === undefined
        ? undefined
        : { generation: row.generation, revision: row.revision, placedGeneration: row.placedGeneration };
    });

  it("grows the generation, and neither the revision nor the placed generation", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const id = await create(debuggerHub, "src/a.ts");

    expect(await bump(debuggerHub, id)).toEqual({ generation: 2, revision: 1, placedGeneration: 1 });
  });

  it("changes nothing when the breakpoint is no longer at that generation", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const id = await create(debuggerHub, "src/a.ts");
    await debuggerHub.patch("owner", `/breakpoints/${id}`, { line: 9 });

    expect(await bump(debuggerHub, id, { generation: 1 })).toBeUndefined();
  });

  it("changes nothing for a disabled breakpoint", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const id = await create(debuggerHub, "src/a.ts");
    await debuggerHub.patch("owner", `/breakpoints/${id}`, { enabled: false });

    expect(await bump(debuggerHub, id)).toBeUndefined();
  });

  it("changes nothing when the breakpoint has no more than the minimum time left", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const id = await create(debuggerHub, "src/a.ts");

    expect(await bump(debuggerHub, id, { minLeftMs: 3_700_000 })).toBeUndefined();
  });
});
