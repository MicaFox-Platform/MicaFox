import { sql } from "kysely";
import { describe, expect, it } from "vitest";

import { useInstances } from "../../../test/sdk/instances-kit.js";
import { connectInstance } from "../../../test/sdk/sdk-instance.js";
import { openSharedDebuggerHub, startDebuggerHub } from "../../../test/server/debugger-hub.js";

const { connect, create, newService } = useInstances();

describe("sending breakpoints", () => {
  it("sends a new instance its breakpoints, oldest first, with wire ids, the time left and limits", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const first = await create(debuggerHub, { service, file: "src/a.ts", line: 3, limits: { maxDepth: 2 } });
    const second = await create(debuggerHub, { service, file: "src/b.ts", expiresInMs: 120_000 });

    const instance = await connect(debuggerHub, { service });
    const [list] = await instance.waitForLists(1);

    expect(list?.map(({ id, file, line }) => ({ id, file, line }))).toEqual([
      { id: `${first}.1`, file: "src/a.ts", line: 3 },
      { id: `${second}.1`, file: "src/b.ts", line: 1 },
    ]);
    expect(list?.[0]?.limits).toEqual({ maxDepth: 2 });
    expect(list?.[1]?.expiresInMs).toBeGreaterThan(119_000);
    expect(list?.[1]?.expiresInMs).toBeLessThanOrEqual(120_000);
  });

  it("sends only the breakpoints that target the instance's service and labels", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const all = await create(debuggerHub, { service, file: "src/all.ts" });
    const eu = await create(debuggerHub, { service, labels: { region: "eu" }, file: "src/eu.ts" });
    await create(debuggerHub, { service: newService(), file: "src/other-service.ts" });
    await create(debuggerHub, { service, labels: { region: "us" }, file: "src/us.ts" });

    const instance = await connect(debuggerHub, { service, labels: { region: "eu", extra: "x" } });
    const [list] = await instance.waitForLists(1);

    expect(list?.map(({ id }) => id)).toEqual([`${all}.1`, `${eu}.1`]);
  });

  it("sends the full list again when a breakpoint is created, moved and deleted", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const instance = await connect(debuggerHub, { service });
    await instance.waitForLists(1);

    const id = await create(debuggerHub, { service, file: "src/a.ts" });
    const created = (await instance.waitForLists(2))[1];
    await debuggerHub.patch("owner", `/breakpoints/${id}`, { line: 9 });
    const moved = (await instance.waitForLists(3))[2];
    await debuggerHub.delete("owner", `/breakpoints/${id}`);
    const deleted = (await instance.waitForLists(4))[3];

    expect(created?.map(({ id: wireId }) => wireId)).toEqual([`${id}.1`]);
    expect(moved?.map(({ id: wireId, line }) => [wireId, line])).toEqual([[`${id}.2`, 9]]);
    expect(deleted).toEqual([]);
  });

  it("keeps a breakpoint's generation when its time is extended, and sends the new time left", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service, expiresInMs: 120_000 });
    const instance = await connect(debuggerHub, { service });
    await instance.waitForLists(1);

    await debuggerHub.patch("owner", `/breakpoints/${id}`, { expiresInMs: 600_000 });
    const extended = (await instance.waitForLists(2))[1];

    expect(extended?.[0]?.id).toBe(`${id}.1`);
    expect(extended?.[0]?.expiresInMs).toBeGreaterThan(599_000);
  });

  it("computes the time left when the list is sent, not when the breakpoint was made", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    await create(debuggerHub, { service, expiresInMs: 120_000 });
    debuggerHub.advance(100_000);

    const instance = await connect(debuggerHub, { service });
    const [list] = await instance.waitForLists(1);

    expect(list?.[0]?.expiresInMs).toBeLessThanOrEqual(20_000);
    expect(list?.[0]?.expiresInMs).toBeGreaterThan(19_000);
  });
});

describe("the cache of an environment", () => {
  it("loads on the environment's first session with the counters, leaving out the breakpoints that are not active", async () => {
    const debuggerHub = await startDebuggerHub();
    try {
      const service = newService();
      const active = await create(debuggerHub, { service, file: "src/active.ts" });
      const done = await create(debuggerHub, { service, file: "src/done.ts", hitLimit: 5 });
      const expired = await create(debuggerHub, { service, file: "src/expired.ts" });
      const disabled = await create(debuggerHub, { service, file: "src/disabled.ts" });
      await debuggerHub.patch("owner", `/breakpoints/${disabled}`, { enabled: false });
      await debuggerHub.query(sql`update debugger_breakpoints set hits = hit_limit where id = ${done}`);
      await debuggerHub.query(sql`update debugger_breakpoints set expires_at = now() - interval '1 minute'
        where id = ${expired}`);

      const instance = await connectInstance(debuggerHub.url, { service });
      const [list] = await instance.waitForLists(1);
      await instance.close();

      expect(list?.map(({ id }) => id)).toEqual([`${active}.1`]);
    } finally {
      await debuggerHub.stop();
    }
  });
});
