import { sql } from "kysely";
import type { Transaction } from "kysely";

import type { HubTables } from "../../db/index.js";

/**
 * The names of the users among `userIds` who are members of `orgId`, read through `db`, a transaction of that
 * organization. `users` is a global table that also holds emails: a feature reads only the names of the members of
 * its own organization, and only through here.
 */
export const readMemberNames = async (
  db: Transaction<HubTables>,
  orgId: string,
  userIds: readonly string[],
): Promise<ReadonlyMap<string, string>> => {
  if (userIds.length === 0) {
    return new Map();
  }
  const { rows } = await sql<{ id: string; name: string }>`
    select users.id, users.name from users
    join memberships on memberships.user_id = users.id and memberships.org_id = ${orgId}
    where users.id = any(${[...new Set(userIds)]}::uuid[])
  `.execute(db);
  return new Map(rows.map((row) => [row.id, row.name]));
};
