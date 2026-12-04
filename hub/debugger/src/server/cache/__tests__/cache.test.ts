import type { HubEvent, ProtocolAccess } from "@micafox/hub-core";
import { describe, expect, it, vi } from "vitest";

import { openSharedDebuggerHub } from "../../../../test/server/debugger-hub.js";
import type { DebuggerHub } from "../../../../test/server/debugger-hub.js";
import { createBreakpointCache } from "../index.js";

// The cache over the hub's database, with events handed in by the test and a database that fails while `isDown`
const setup = (debuggerHub: DebuggerHub) => {
  const listeners = new Set<(event: HubEvent) => void>();
  const state = { isDown: false };
  const forOrg: ProtocolAccess["forOrg"] = async (orgId, run) => {
    if (state.isDown) {
      throw new Error("connection refused");
    }
    return await debuggerHub.hub.db.forOrg(orgId, run);
  };
  const cache = createBreakpointCache({
    forOrg,
    now: debuggerHub.now,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    warnCollapsed: vi.fn(),
  });
  const changed = (breakpointId: string, orgId = debuggerHub.orgId): void => {
    listeners.forEach((listener) => {
      listener({
        type: "debugger.breakpoint.changed",
        orgId,
        environmentId: debuggerHub.environmentId,
        actor: { userId: "system" },
        data: { breakpointId, environmentId: debuggerHub.environmentId },
      });
    });
  };
  const scope = { orgId: debuggerHub.orgId, environmentId: debuggerHub.environmentId };
  return { cache, changed, state, scope, listeners };
};

const create = async (debuggerHub: DebuggerHub, file: string): Promise<string> => {
  const reply = await debuggerHub.post("owner", `/environments/${debuggerHub.environmentId}/breakpoints`, {
    file,
    line: 1,
  });
  return String(reply.body.id);
};

const filesOf = (cache: ReturnType<typeof setup>["cache"], environmentId: string): string[] =>
  cache
    .breakpointsOf(environmentId)
    .map((row) => row.file)
    .sort();

describe("the breakpoint cache", () => {
  it("holds nothing of an environment until it is ready, then its breakpoints", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const id = await create(debuggerHub, "src/a.ts");
    const { cache, scope } = setup(debuggerHub);
    const before = cache.breakpointsOf(scope.environmentId);

    await cache.ready(scope);

    expect(before).toEqual([]);
    expect(cache.find(scope.environmentId, id)?.file).toBe("src/a.ts");
  });

  it("reads a changed breakpoint again, and loses a deleted one, telling who listens", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const kept = await create(debuggerHub, "src/a.ts");
    const deleted = await create(debuggerHub, "src/b.ts");
    const { cache, changed, scope } = setup(debuggerHub);
    const removed: string[] = [];
    cache.onRemoved((_environmentId, breakpointId) => removed.push(breakpointId));
    await cache.ready(scope);
    await debuggerHub.patch("owner", `/breakpoints/${kept}`, { file: "src/moved.ts" });
    await debuggerHub.delete("owner", `/breakpoints/${deleted}`);

    changed(kept);
    changed(deleted);
    await cache.ready(scope);

    expect(filesOf(cache, scope.environmentId)).toEqual(["src/moved.ts"]);
    expect(removed).toEqual([deleted]);
  });

  it("ignores an event of another organization", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const id = await create(debuggerHub, "src/a.ts");
    const { cache, changed, scope } = setup(debuggerHub);
    await cache.ready(scope);
    await debuggerHub.patch("owner", `/breakpoints/${id}`, { file: "src/moved.ts" });

    changed(id, debuggerHub.strangerOrgId);
    await cache.ready(scope);

    expect(filesOf(cache, scope.environmentId)).toEqual(["src/a.ts"]);
  });

  it("rejects a load that fails, and loads again on the next call", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    await create(debuggerHub, "src/a.ts");
    const { cache, state, scope } = setup(debuggerHub);
    state.isDown = true;

    await expect(cache.ready(scope)).rejects.toThrow("could not be loaded");
    state.isDown = false;
    await cache.ready(scope);

    expect(filesOf(cache, scope.environmentId)).toEqual(["src/a.ts"]);
  });

  it("stops listening to events when stopped", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const { cache, listeners } = setup(debuggerHub);

    cache.stop();

    expect(listeners.size).toBe(0);
  });

  it("keeps serving its rows when a change cannot be read, and loads them all again on the next call", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const id = await create(debuggerHub, "src/a.ts");
    const { cache, changed, state, scope } = setup(debuggerHub);
    await cache.ready(scope);
    await debuggerHub.patch("owner", `/breakpoints/${id}`, { file: "src/moved.ts" });
    state.isDown = true;
    changed(id);
    await cache.ready(scope);
    const whileDown = cache.find(scope.environmentId, id)?.file;

    state.isDown = false;
    await cache.ready(scope);

    expect(whileDown).toBe("src/a.ts");
    expect(cache.find(scope.environmentId, id)?.file).toBe("src/moved.ts");
  });

  it("lets go of a breakpoint that ran out more than 24 h ago, telling who listens", async () => {
    const debuggerHub = await openSharedDebuggerHub();
    const id = await create(debuggerHub, "src/a.ts");
    const { cache, scope } = setup(debuggerHub);
    const removed: string[] = [];
    cache.onRemoved((_environmentId, breakpointId) => removed.push(breakpointId));
    await cache.ready(scope);

    debuggerHub.advance(3_600_000 + 86_400_001);
    await cache.ready(scope);

    expect(cache.find(scope.environmentId, id)).toBeUndefined();
    expect(removed).toEqual([id]);
  });
});
