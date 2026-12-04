import type { BreakpointRow } from "./queries.js";
import { deriveState } from "./state.js";
import type { BreakpointFields } from "./state.js";
import type { BreakpointReply } from "../../schema/index.js";

/** The fields the rules of a breakpoint read, from its row. */
export const fieldsOf = (row: BreakpointRow): BreakpointFields => ({
  file: row.file,
  line: row.line,
  service: row.service,
  labels: row.labels,
  limits: row.limits,
  hitLimit: row.hitLimit,
  hits: row.hits,
  expiresAt: row.expiresAt,
  enabled: row.enabled,
  generation: row.generation,
  placedGeneration: row.placedGeneration,
  revision: row.revision,
});

/**
 * The breakpoint as the API answers it at `nowMs`. `names` holds the names of the organization's members; a creator
 * who left it is answered by id only. `instances` is the summary of its statuses.
 */
export const toReply = (
  row: BreakpointRow,
  context: { names: ReadonlyMap<string, string>; nowMs: number; instances: BreakpointReply["instances"] },
): BreakpointReply => {
  const name = context.names.get(row.createdBy);
  return {
    id: row.id,
    environmentId: row.environmentId,
    file: row.file,
    line: row.line,
    service: row.service,
    labels: row.labels,
    limits: row.limits,
    hitLimit: row.hitLimit,
    hits: row.hits,
    dropped: row.dropped,
    expiresAt: row.expiresAt.toISOString(),
    enabled: row.enabled,
    state: deriveState(fieldsOf(row), context.nowMs),
    revision: row.revision,
    createdBy: name === undefined ? { id: row.createdBy } : { id: row.createdBy, name },
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    instances: context.instances,
  };
};
