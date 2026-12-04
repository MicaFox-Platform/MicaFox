import type { BreakpointRow } from "../../src/server/breakpoints/index.js";

/** The time unit tests stand at. */
export const NOW = Date.parse("2026-11-20T10:00:00Z");

/** A breakpoint as its table holds it: active, aimed at every instance, created at `NOW`, with an hour left. */
export const rowOf = (overrides: Partial<BreakpointRow> = {}): BreakpointRow => ({
  id: "0b6f3a52-6a3e-4e55-9d0c-6f1c1d2b8a01",
  orgId: "5d1b64b5-3c53-4f6f-8f0a-2f2f5b8f7a10",
  projectId: "9a1f7b34-0c7a-4a39-8c1d-3a7f1c2e5b60",
  environmentId: "c2f4e6a8-1b3d-4f57-9a8c-0e2d4f6a8b10",
  file: "src/orders/checkout.ts",
  line: 42,
  service: null,
  labels: {},
  limits: {},
  hitLimit: 100,
  hits: 0,
  dropped: 0,
  expiresAt: new Date(NOW + 3_600_000),
  enabled: true,
  generation: 1,
  placedGeneration: 1,
  revision: 1,
  createdBy: "7e3c1a90-5b2d-4c68-b1f4-8d9a0c2e4f61",
  createdAt: new Date(NOW - 60_000),
  updatedAt: new Date(NOW - 60_000),
  ...overrides,
});
