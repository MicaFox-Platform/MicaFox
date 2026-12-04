import type { StoredStatus } from "../../src/server/statuses/index.js";

/** A status of the breakpoint `bp-1` on the instance `a`, recorded at `atMs`, for generation 1. */
export const statusOf = (overrides: Partial<StoredStatus> = {}): StoredStatus => ({
  orgId: "org-1",
  environmentId: "env-1",
  breakpointId: "bp-1",
  instanceId: "a",
  status: "active",
  message: undefined,
  generation: 1,
  updatedAtMs: 1000,
  ...overrides,
});
