import { sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";

import { startDebuggerHub } from "../../../test/server/debugger-hub.js";
import type { DebuggerHub } from "../../../test/server/debugger-hub.js";

let started: DebuggerHub | undefined;

afterEach(async () => {
  await started?.stop();
  started = undefined;
});

// A breakpoint of the seeded organization with one status and one snapshot
const addRows = async (debuggerHub: DebuggerHub): Promise<void> => {
  await debuggerHub.post("owner", `/environments/${debuggerHub.environmentId}/breakpoints`, {
    file: "src/a.ts",
    line: 1,
  });
  await debuggerHub.query(sql`insert into debugger_breakpoint_statuses
    (org_id, breakpoint_id, instance_id, status, generation, updated_at)
    select org_id, id, 'checkout-7d9f', 'active', 1, now() from debugger_breakpoints`);
  await debuggerHub.query(sql`insert into debugger_snapshots
    (org_id, project_id, environment_id, breakpoint_id, file, line, instance_id, hostname, time, received_at,
      size_bytes, stack, variables)
    select org_id, project_id, environment_id, id, file, line, 'checkout-7d9f', 'checkout-7d9f', now(), now(),
      2, '[]', '{}' from debugger_breakpoints`);
};

const countsIn = async (debuggerHub: DebuggerHub, orgId: string): Promise<number[]> =>
  await debuggerHub.hub.db.forOrg(
    orgId,
    async (trx) =>
      await Promise.all(
        ["debugger_breakpoints", "debugger_breakpoint_statuses", "debugger_snapshots"].map(async (table) => {
          const { rows } = await sql<{ count: number }>`select count(*)::int as count from ${sql.table(table)}`.execute(
            trx,
          );
          return rows[0]?.count ?? -1;
        }),
      ),
  );

describe("0001-breakpoints-statuses-snapshots", () => {
  it("shows each organization only its own rows of the three tables", async () => {
    started = await startDebuggerHub();
    await addRows(started);

    const counts = [await countsIn(started, started.orgId), await countsIn(started, started.strangerOrgId)];

    expect(counts).toEqual([
      [1, 1, 1],
      [0, 0, 0],
    ]);
  });

  it("refuses a breakpoint whose environment belongs to another organization", async () => {
    started = await startDebuggerHub();
    const { environmentId, strangerOrgId, users } = started;

    const insert = started.query(sql`insert into debugger_breakpoints (org_id, project_id, environment_id, file, line,
        hit_limit, expires_at, created_by, created_at, updated_at)
      select ${strangerOrgId}, project_id, id, 'src/a.ts', 1, 100, now(), ${users.owner}, now(), now()
      from environments where id = ${environmentId}`);

    await expect(insert).rejects.toThrow(/foreign key/);
  });

  it("refuses a status whose breakpoint belongs to another organization", async () => {
    started = await startDebuggerHub();
    await started.post("owner", `/environments/${started.environmentId}/breakpoints`, { file: "src/a.ts", line: 1 });

    const insert = started.query(sql`insert into debugger_breakpoint_statuses
        (org_id, breakpoint_id, instance_id, status, generation, updated_at)
      select ${started.strangerOrgId}, id, 'checkout-7d9f', 'active', 1, now() from debugger_breakpoints`);

    await expect(insert).rejects.toThrow(/foreign key/);
  });
});
