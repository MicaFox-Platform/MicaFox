import { sql } from "kysely";

import type { DebuggerHub } from "./debugger-hub.js";

/** What the rows `addBreakpoints` writes look like; active ones unless said otherwise. */
export interface RowsShape {
  count: number;
  environmentId?: string;
  enabled?: boolean;
  /** Milliseconds from the hub's now; negative for rows whose time ran out. */
  expiresInMs?: number;
}

/**
 * Writes `count` breakpoints straight to the table, as a fast way to bring an environment to the active cap; they
 * belong to the seeded owner.
 */
export const addBreakpoints = async (debuggerHub: DebuggerHub, shape: RowsShape): Promise<void> => {
  const environmentId = shape.environmentId ?? debuggerHub.environmentId;
  const expiresAt = new Date(debuggerHub.now() + (shape.expiresInMs ?? 3_600_000));
  await debuggerHub.query(sql`
    insert into debugger_breakpoints (org_id, project_id, environment_id, file, line, hit_limit, expires_at, enabled,
      created_by, created_at, updated_at)
    select org_id, project_id, id, 'src/filler.ts', line, 100, ${expiresAt.toISOString()}::timestamptz,
      ${shape.enabled ?? true}, ${debuggerHub.users.owner}, now(), now()
    from environments, generate_series(1, ${shape.count}) as line
    where environments.id = ${environmentId}
  `);
};
