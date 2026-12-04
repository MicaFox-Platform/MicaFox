import type { Breakpoints } from "@micafox/protocol";

import { matchesTarget } from "./target.js";
import type { Aimed } from "./target.js";
import { formatWireId } from "./wire-id.js";
import { MAX_ACTIVE_BREAKPOINTS, MAX_EXPIRES_IN_MS } from "../../schema/index.js";
import { deriveState } from "../breakpoints/index.js";
import type { BreakpointRow } from "../breakpoints/index.js";

const byAge = (left: BreakpointRow, right: BreakpointRow): number =>
  left.createdAt.getTime() - right.createdAt.getTime() || left.id.localeCompare(right.id);

/**
 * The `breakpoints` message for an instance at `nowMs`: its active breakpoints, oldest first, with the time each has
 * left. Expired, disabled and done ones are left out, as the SDK removes what a list does not hold.
 */
export const toBreakpointsMessage = (rows: readonly BreakpointRow[], instance: Aimed, nowMs: number): Breakpoints => ({
  version: 1,
  module: "debugger",
  type: "breakpoints",
  breakpoints: rows
    .filter((row) => deriveState(row, nowMs) === "active" && matchesTarget(row, instance))
    .sort(byAge)
    .slice(0, MAX_ACTIVE_BREAKPOINTS)
    .map((row) => ({
      id: formatWireId(row.id, row.generation),
      file: row.file,
      line: row.line,
      // The SDK expires it by itself ([ADR 0018]); at least 1 since a breakpoint that ran out is left out above
      expiresInMs: Math.min(row.expiresAt.getTime() - nowMs, MAX_EXPIRES_IN_MS),
      limits: row.limits,
    })),
});
