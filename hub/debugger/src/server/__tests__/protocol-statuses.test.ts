import { sql } from "kysely";
import { describe, expect, it } from "vitest";

import { eventually } from "../../../test/sdk/eventually.js";
import { useInstances } from "../../../test/sdk/instances-kit.js";
import { openSharedDebuggerHub } from "../../../test/server/debugger-hub.js";
import type { DebuggerHub } from "../../../test/server/debugger-hub.js";

const { connect, create, newService } = useInstances();

type Item = Record<string, unknown>;

const statusesOf = async (debuggerHub: DebuggerHub, breakpointId: string, query = ""): Promise<Item[]> =>
  (await debuggerHub.get("member", `/breakpoints/${breakpointId}/statuses${query}`)).body.items as Item[];

const countsOf = async (debuggerHub: DebuggerHub, breakpointId: string): Promise<Item> =>
  (await debuggerHub.get("member", `/breakpoints/${breakpointId}`)).body.instances as Item;

describe("GET /api/v1/debugger/breakpoints/{breakpointId}/statuses", () => {
  it("shows what an instance reported: its status, message and that it is online and current", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const instance = await connect(debuggerHub, { service });
    await instance.waitForLists(1);

    instance.sendStatus({ breakpointId: `${id}.1`, status: "error", message: "no code at or after line 42" });

    const [item] = await eventually(async () => {
      const items = await statusesOf(debuggerHub, id);
      expect(items).toHaveLength(1);
      return items;
    });
    const { updatedAt, ...rest } = item ?? {};
    expect(rest).toEqual({
      instanceId: instance.instanceId,
      online: true,
      status: "error",
      message: "no code at or after line 42",
      current: true,
    });
    expect(Date.parse(String(updatedAt))).toBeLessThanOrEqual(debuggerHub.now());
  });

  it("shows a status the hub does not know as unknown", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const instance = await connect(debuggerHub, { service });
    await instance.waitForLists(1);

    instance.sendStatus({ breakpointId: `${id}.1`, status: "paused" });

    await eventually(async () => {
      expect((await statusesOf(debuggerHub, id)).map((item) => item.status)).toEqual(["unknown"]);
    });
  });

  it("keeps the last status of an instance that went offline, shown as offline", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const instance = await connect(debuggerHub, { service });
    await instance.waitForLists(1);
    instance.sendStatus({ breakpointId: `${id}.1`, status: "active" });
    await eventually(async () => {
      expect(await statusesOf(debuggerHub, id)).toHaveLength(1);
    });

    await instance.close();

    await eventually(async () => {
      expect((await statusesOf(debuggerHub, id)).map((item) => [item.status, item.online])).toEqual([
        ["active", false],
      ]);
    });
  });

  it("shows no answer for an online instance that has not answered 10 s after its list was sent", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const instance = await connect(debuggerHub, { service });
    await instance.waitForLists(1);
    const within = await statusesOf(debuggerHub, id);

    debuggerHub.advance(10_000);
    const after = await statusesOf(debuggerHub, id);

    expect(within).toEqual([]);
    expect(after.map((item) => [item.instanceId, item.status, item.online])).toEqual([
      [instance.instanceId, "noAnswer", true],
    ]);
  });

  it("marks a status from before the breakpoint was placed anew as not current", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const instance = await connect(debuggerHub, { service });
    await instance.waitForLists(1);
    instance.sendStatus({ breakpointId: `${id}.1`, status: "active" });
    await eventually(async () => {
      expect(await statusesOf(debuggerHub, id)).toHaveLength(1);
    });

    await debuggerHub.patch("owner", `/breakpoints/${id}`, { line: 9 });
    await instance.waitForLists(2);

    expect((await statusesOf(debuggerHub, id)).map((item) => [item.status, item.current])).toEqual([["active", false]]);
  });

  it("ignores a status for an older generation than the stored one", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const sentinel = await create(debuggerHub, { service, file: "src/sentinel.ts" });
    const instance = await connect(debuggerHub, { service });
    await instance.waitForLists(1);
    await debuggerHub.patch("owner", `/breakpoints/${id}`, { line: 9 });
    await instance.waitForLists(2);

    instance.sendStatus({ breakpointId: `${id}.2`, status: "active" });
    instance.sendStatus({ breakpointId: `${id}.1`, status: "error" });
    instance.sendStatus({ breakpointId: `${sentinel}.1`, status: "active" });

    // Frames are handled in order: once the sentinel shows, the stale status has been seen
    await eventually(async () => {
      expect(await statusesOf(debuggerHub, sentinel)).toHaveLength(1);
    });
    expect((await statusesOf(debuggerHub, id)).map((item) => item.status)).toEqual(["active"]);
  });

  it("drops a status of an unknown breakpoint and ignores other messages, so nothing is shown or stored", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const instance = await connect(debuggerHub, { service });
    await instance.waitForLists(1);

    instance.sendStatus({ breakpointId: "00000000-0000-4000-8000-000000000009.1", status: "active" });
    instance.send({
      version: 1,
      module: "debugger",
      type: "snapshot",
      breakpointId: `${id}.1`,
      time: 0,
      stack: [],
      variables: [],
    });
    instance.sendStatus({ breakpointId: "not-an-id", status: "active" });
    instance.sendStatus({ breakpointId: `${id}.1`, status: "active" });

    await eventually(async () => {
      expect(await statusesOf(debuggerHub, id)).toHaveLength(1);
    });
    const [rows] = await debuggerHub.query(sql<{ count: number }>`select count(*)::int as count
      from debugger_breakpoint_statuses where breakpoint_id <> ${id} and instance_id = ${instance.instanceId}`);
    expect(rows?.count).toBe(0);
  });

  it("pages the statuses by instance", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const first = await connect(debuggerHub, { service });
    const second = await connect(debuggerHub, { service });
    await Promise.all([first.waitForLists(1), second.waitForLists(1)]);
    first.sendStatus({ breakpointId: `${id}.1`, status: "active" });
    second.sendStatus({ breakpointId: `${id}.1`, status: "active" });
    await eventually(async () => {
      expect(await statusesOf(debuggerHub, id)).toHaveLength(2);
    });

    const page = await debuggerHub.get("member", `/breakpoints/${id}/statuses?limit=1`);
    const next = await debuggerHub.get(
      "member",
      `/breakpoints/${id}/statuses?limit=1&cursor=${String(page.body.nextCursor)}`,
    );

    const ids = [(page.body.items as Item[])[0]?.instanceId, (next.body.items as Item[])[0]?.instanceId];
    expect(ids).toEqual([first.instanceId, second.instanceId].sort());
    expect(next.body.nextCursor).toBeUndefined();
  });

  it("answers 404 for another organization's or an unknown breakpoint and 400 for a cursor it did not make", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const id = await create(debuggerHub, { service: newService() });

    const stranger = await debuggerHub.get("stranger", `/breakpoints/${id}/statuses`);
    const unknown = await debuggerHub.get("member", "/breakpoints/00000000-0000-4000-8000-000000000009/statuses");
    const bad = await debuggerHub.get("member", `/breakpoints/${id}/statuses?cursor=nonsense`);

    expect([stranger.status, unknown.status, bad.status]).toEqual([404, 404, 400]);
  });
});

describe("the summary of a breakpoint's instances", () => {
  it("counts the online instances that target it, by their last status", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const working = await connect(debuggerHub, { service });
    const failing = await connect(debuggerHub, { service });
    await Promise.all([working.waitForLists(1), failing.waitForLists(1)]);

    working.sendStatus({ breakpointId: `${id}.1`, status: "active" });
    failing.sendStatus({ breakpointId: `${id}.1`, status: "error", message: "no code" });

    await eventually(async () => {
      expect(await countsOf(debuggerHub, id)).toMatchObject({ active: 1, error: 1, pending: 0, noAnswer: 0 });
    });
  });

  it("stops counting an instance that goes offline", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const staying = await connect(debuggerHub, { service });
    const leaving = await connect(debuggerHub, { service });
    await Promise.all([staying.waitForLists(1), leaving.waitForLists(1)]);
    staying.sendStatus({ breakpointId: `${id}.1`, status: "active" });
    leaving.sendStatus({ breakpointId: `${id}.1`, status: "active" });
    await eventually(async () => {
      expect(await countsOf(debuggerHub, id)).toMatchObject({ active: 2 });
    });

    await leaving.close();

    await eventually(async () => {
      expect(await countsOf(debuggerHub, id)).toMatchObject({ active: 1 });
    });
  });

  it("counts an instance that did not answer as no answer once 10 s have passed", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const instance = await connect(debuggerHub, { service });
    await instance.waitForLists(1);
    const within = await countsOf(debuggerHub, id);

    debuggerHub.advance(10_000);

    expect(within).toMatchObject({ noAnswer: 0 });
    expect(await countsOf(debuggerHub, id)).toMatchObject({ noAnswer: 1 });
  });

  it("does not count an instance that no longer runs the debugger, though it answered before", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const before = await connect(debuggerHub, { service });
    await before.waitForLists(1);
    before.sendStatus({ breakpointId: `${id}.1`, status: "active" });
    await eventually(async () => {
      expect(await countsOf(debuggerHub, id)).toMatchObject({ active: 1 });
    });

    await connect(debuggerHub, { service, instanceId: before.instanceId, modules: [] });

    await eventually(async () => {
      expect(await countsOf(debuggerHub, id)).toMatchObject({ active: 0, noAnswer: 0 });
    });
  });

  it("does not count an instance the breakpoint does not target", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const other = await connect(debuggerHub, { service: newService() });
    await other.waitForLists(1);
    other.sendStatus({ breakpointId: `${id}.1`, status: "active" });

    debuggerHub.advance(10_000);

    expect(await countsOf(debuggerHub, id)).toMatchObject({ active: 0, noAnswer: 0 });
  });
});

describe("what the debugger writes of the statuses", () => {
  it("writes the latest status through the write queue and announces it", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const instance = await connect(debuggerHub, { service });
    await instance.waitForLists(1);

    instance.sendStatus({ breakpointId: `${id}.1`, status: "pending" });
    instance.sendStatus({ breakpointId: `${id}.1`, status: "error", message: "no code" });

    const row = await eventually(async () => {
      const [found] = await debuggerHub.query(sql<{ status: string; message: string; generation: number }>`
        select status, message, generation from debugger_breakpoint_statuses
        where breakpoint_id = ${id} and instance_id = ${instance.instanceId}`);
      expect(found).toBeDefined();
      return found;
    });
    expect(row).toEqual({ status: "error", message: "no code", generation: 1 });
    expect(debuggerHub.published.filter((event) => event.type === "debugger.statuses.changed")).toContainEqual({
      type: "debugger.statuses.changed",
      orgId: debuggerHub.orgId,
      environmentId: debuggerHub.environmentId,
      data: { environmentId: debuggerHub.environmentId },
    });
  });

  it("removes a breakpoint's statuses with the breakpoint", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const instance = await connect(debuggerHub, { service });
    await instance.waitForLists(1);
    instance.sendStatus({ breakpointId: `${id}.1`, status: "active" });
    await eventually(async () => {
      expect(await statusesOf(debuggerHub, id)).toHaveLength(1);
    });

    await debuggerHub.delete("owner", `/breakpoints/${id}`);

    expect((await debuggerHub.get("member", `/breakpoints/${id}/statuses`)).status).toBe(404);
  });
});

describe("an expired status", () => {
  const generationOf = async (debuggerHub: DebuggerHub, breakpointId: string): Promise<[number, number]> => {
    const [row] = await debuggerHub.query(sql<{ generation: number; revision: number }>`
      select generation, revision from debugger_breakpoints where id = ${breakpointId}`);
    return [row?.generation ?? 0, row?.revision ?? 0];
  };

  it("places the breakpoint anew under the next generation when the hub still has time on it", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const instance = await connect(debuggerHub, { service });
    await instance.waitForLists(1);

    instance.sendStatus({ breakpointId: `${id}.1`, status: "expired" });

    const lists = await instance.waitForLists(2);
    expect(lists[1]?.map((breakpoint) => breakpoint.id)).toEqual([`${id}.2`]);
    expect(await generationOf(debuggerHub, id)).toEqual([2, 1]);
    expect(debuggerHub.published.filter((event) => event.type === "debugger.breakpoint.changed")).toContainEqual(
      expect.objectContaining({ data: { breakpointId: id, environmentId: debuggerHub.environmentId } }),
    );
  });

  it("does not place it anew again within 30 s, and does after", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const service = newService();
    const id = await create(debuggerHub, { service });
    const sentinel = await create(debuggerHub, { service, file: "src/sentinel.ts" });
    const instance = await connect(debuggerHub, { service });
    await instance.waitForLists(1);
    instance.sendStatus({ breakpointId: `${id}.1`, status: "expired" });
    await instance.waitForLists(2);

    debuggerHub.advance(29_000);
    instance.sendStatus({ breakpointId: `${id}.2`, status: "expired" });
    instance.sendStatus({ breakpointId: `${sentinel}.1`, status: "active" });
    await eventually(async () => {
      expect(await statusesOf(debuggerHub, sentinel)).toHaveLength(1);
    });
    const within = await generationOf(debuggerHub, id);
    debuggerHub.advance(1000);
    instance.sendStatus({ breakpointId: `${id}.2`, status: "expired" });
    await instance.waitForLists(3);

    expect(within).toEqual([2, 1]);
    expect(await generationOf(debuggerHub, id)).toEqual([3, 1]);
  });
});
