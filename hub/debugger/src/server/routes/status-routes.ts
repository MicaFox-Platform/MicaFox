import type { FeatureAccess, HubApp } from "@micafox/hub-core";
import { DEFAULT_PAGE_LIMIT, pageOf } from "@micafox/hub-core/schema";

import { breakpointParams, statusReply, statusesQuery } from "../../schema/index.js";
import type { StatusReply, StatusesRequest } from "../../schema/index.js";
import { findBreakpoint } from "../breakpoints/index.js";
import type { DebuggerRuntime } from "../protocol.js";
import { decodeInstanceCursor, encodeInstanceCursor, listSavedStatuses } from "../statuses/index.js";

// The rows after the cursor's instance, at most `limit` of them; `nextCursor` unless that is the last page
const pageOfRows = (
  rows: readonly StatusReply[],
  request: StatusesRequest,
): { items: StatusReply[]; nextCursor?: string } => {
  // Validation fills in the default `limit`, which the type cannot know
  const limit = request.limit ?? DEFAULT_PAGE_LIMIT;
  const after = request.cursor === undefined ? undefined : decodeInstanceCursor(request.cursor);
  const rest = after === undefined ? rows : rows.filter((row) => row.instanceId > after);
  const items = rest.slice(0, limit);
  const last = items.at(-1);
  return rest.length > limit && last !== undefined
    ? { items, nextCursor: encodeInstanceCursor(last.instanceId) }
    : { items };
};

/** `GET …/breakpoints/{breakpointId}/statuses` of docs/api/hub/debugger.md#statuses. */
export const addStatusRoutes = (app: HubApp, access: FeatureAccess, runtime: DebuggerRuntime): void => {
  app.get(
    "/breakpoints/:breakpointId/statuses",
    { schema: { params: breakpointParams, querystring: statusesQuery, response: { 200: pageOf(statusReply) } } },
    async (request) =>
      await access.inOwningOrg(request, async (db, context) => {
        const row = await findBreakpoint(db, request.params.breakpointId);
        if (row === undefined) {
          return undefined;
        }
        access.requireCan(context, "debugger.breakpoint.read");
        const saved = await listSavedStatuses(db, row.id);
        return pageOfRows(runtime.statusesOf(row, saved, access.now()), request.query);
      }),
  );
};
