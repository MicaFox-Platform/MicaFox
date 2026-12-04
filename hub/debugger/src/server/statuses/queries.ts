import { sql } from "kysely";
import type { Transaction } from "kysely";

import type { SavedStatus } from "./answer.js";

/** The most statuses of one breakpoint read: the latest by time, which keeps a long-lived breakpoint's read bounded. */
const MAX_SAVED = 2000;

/** The statuses the table holds for a breakpoint, by instance: the latest `MAX_SAVED` by time. */
export const listSavedStatuses = async (
  trx: Transaction<unknown>,
  breakpointId: string,
): Promise<Map<string, SavedStatus>> => {
  const { rows } = await sql<{
    instanceId: string;
    status: string;
    message: string | null;
    generation: number;
    updatedAt: Date;
  }>`select instance_id as "instanceId", status, message, generation, updated_at as "updatedAt"
    from debugger_breakpoint_statuses
    where breakpoint_id = ${breakpointId}
    order by updated_at desc
    limit ${MAX_SAVED}`.execute(trx);
  return new Map(
    rows.map((row) => [
      row.instanceId,
      {
        status: row.status,
        message: row.message ?? undefined,
        generation: row.generation,
        updatedAtMs: row.updatedAt.getTime(),
      },
    ]),
  );
};
