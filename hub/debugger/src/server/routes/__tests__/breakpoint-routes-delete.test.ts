import { sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";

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

// A breakpoint with the status an instance reported for it, as the intake will write it
const createWithStatus = async (debuggerHub: DebuggerHub): Promise<string> => {
  const reply = await debuggerHub.post("owner", `/environments/${debuggerHub.environmentId}/breakpoints`, {
    file: "src/a.ts",
    line: 1,
  });
  const id = String(reply.body.id);
  await debuggerHub.query(sql`insert into debugger_breakpoint_statuses
    (org_id, breakpoint_id, instance_id, status, generation, updated_at)
    select org_id, id, 'checkout-7d9f', 'active', 1, now() from debugger_breakpoints where id = ${id}`);
  debuggerHub.published.length = 0;
  debuggerHub.resends.length = 0;
  return id;
};

describe("DELETE /api/v1/debugger/breakpoints/{breakpointId}", () => {
  it("answers 204 and removes the breakpoint with its statuses", async () => {
    const debuggerHub = await start();
    const id = await createWithStatus(debuggerHub);

    const reply = await debuggerHub.delete("member", `/breakpoints/${id}`);
    const after = await debuggerHub.get("member", `/breakpoints/${id}`);
    const statuses = await debuggerHub.query(sql`select instance_id from debugger_breakpoint_statuses`);

    expect([reply.status, after.status, statuses]).toEqual([204, 404, []]);
  });

  it("publishes debugger.breakpoint.changed and resends the environment's state", async () => {
    const debuggerHub = await start();
    const id = await createWithStatus(debuggerHub);

    await debuggerHub.delete("member", `/breakpoints/${id}`);

    expect([debuggerHub.published.map((event) => [event.type, event.data]), debuggerHub.resends]).toEqual([
      [["debugger.breakpoint.changed", { breakpointId: id, environmentId: debuggerHub.environmentId }]],
      [[debuggerHub.environmentId, "debugger"]],
    ]);
  });

  it("answers 404 to a member of another organization, keeps the breakpoint and publishes nothing", async () => {
    const debuggerHub = await start();
    const id = await createWithStatus(debuggerHub);

    const reply = await debuggerHub.delete("stranger", `/breakpoints/${id}`);
    const mine = await debuggerHub.get("owner", `/breakpoints/${id}`);

    expect([reply.status, mine.status, debuggerHub.published]).toEqual([404, 200, []]);
  });
});
