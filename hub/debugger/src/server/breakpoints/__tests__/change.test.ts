import { describe, expect, it } from "vitest";

import { planChange } from "../change.js";
import type { FieldChanges } from "../change.js";
import { deriveState } from "../state.js";
import type { BreakpointFields } from "../state.js";

const NOW = Date.parse("2026-11-20T10:00:00Z");

const fields = (overrides: Partial<BreakpointFields> = {}): BreakpointFields => ({
  file: "src/a.ts",
  line: 1,
  service: null,
  labels: {},
  limits: { maxDepth: 3, maxItems: 20 },
  hitLimit: 100,
  hits: 0,
  expiresAt: new Date(NOW + 60_000),
  enabled: true,
  generation: 4,
  placedGeneration: 2,
  revision: 7,
  ...overrides,
});

const NO_CHANGES: FieldChanges = {
  enabled: undefined,
  expiresInMs: undefined,
  hitLimit: undefined,
  limits: undefined,
  file: undefined,
  line: undefined,
  service: undefined,
  labels: undefined,
};

const changes = (set: Partial<FieldChanges>): FieldChanges => ({ ...NO_CHANGES, ...set });

describe("deriveState", () => {
  it.each([
    [{ enabled: false, expiresAt: new Date(NOW), hits: 100 }, "disabled"],
    [{ expiresAt: new Date(NOW), hits: 100 }, "expired"],
    [{ hits: 100 }, "done"],
    [{ hits: 99 }, "active"],
  ] as const)("derives %o as %s", (overrides, state) => {
    expect(deriveState(fields(overrides), NOW)).toBe(state);
  });
});

describe("planChange", () => {
  it("finds nothing to change in a body that names no field", () => {
    expect(planChange(fields(), NO_CHANGES, NOW)).toEqual({ kind: "empty" });
  });

  it("finds a body whose fields hold the current values unchanged, limits in any key order", () => {
    const plan = planChange(fields(), changes({ limits: { maxItems: 20, maxDepth: 3 }, enabled: true }), NOW);

    expect(plan).toEqual({ kind: "unchanged" });
  });

  it("replaces the limits as a whole and places the breakpoint anew once with the line", () => {
    const plan = planChange(fields(), changes({ limits: { maxDepth: 3 }, line: 2 }), NOW);

    expect(plan).toMatchObject({
      kind: "changed",
      next: { limits: { maxDepth: 3 }, line: 2, generation: 5, placedGeneration: 5, revision: 8 },
    });
  });

  it("grows the generation once when it moves and revives an expired breakpoint in one change", () => {
    const plan = planChange(
      fields({ expiresAt: new Date(NOW) }),
      changes({ file: "src/b.ts", expiresInMs: 60_000 }),
      NOW,
    );

    expect(plan).toMatchObject({ kind: "changed", next: { generation: 5, placedGeneration: 5 }, becomesActive: true });
  });

  it("always takes a new expiry as a change, counted from now", () => {
    const plan = planChange(fields(), changes({ expiresInMs: 60_000 }), NOW);

    expect(plan).toMatchObject({
      kind: "changed",
      next: { expiresAt: new Date(NOW + 60_000), generation: 4, revision: 8 },
      becomesActive: false,
    });
  });

  it("takes service null over a service as a change of the target only", () => {
    const plan = planChange(fields({ service: "cart" }), changes({ service: null }), NOW);

    expect(plan).toMatchObject({ kind: "changed", next: { service: null, generation: 4, placedGeneration: 2 } });
  });

  it("does not revive a breakpoint that is enabled already", () => {
    const plan = planChange(fields({ expiresAt: new Date(NOW) }), changes({ enabled: true, hitLimit: 5 }), NOW);

    expect(plan).toMatchObject({ kind: "changed", next: { generation: 4 }, becomesActive: false });
  });

  it.each([
    ["file", { file: "src/b.ts" }],
    ["line", { line: 2 }],
    ["limits", { limits: { maxDepth: 3, maxItems: 50 } }],
  ] as const)("places the breakpoint anew on a change of %s", (_field, set) => {
    const plan = planChange(fields(), changes(set), NOW);

    expect(plan).toMatchObject({ kind: "changed", next: { generation: 5, placedGeneration: 5, revision: 8 } });
  });

  it.each([
    ["the target", { service: "cart", labels: { region: "eu" } }],
    ["the hit limit", { hitLimit: 10 }],
    ["the expiry of a breakpoint whose time has not run out", { expiresInMs: 7_200_000 }],
    ["the enabled switch", { enabled: false }],
  ] as const)("keeps the generation on a change of %s", (_change, set) => {
    const plan = planChange(fields(), changes(set), NOW);

    expect(plan).toMatchObject({ kind: "changed", next: { generation: 4, placedGeneration: 2, revision: 8 } });
  });

  it("gives an expired breakpoint a new generation when it is extended, and makes it active", () => {
    const plan = planChange(fields({ expiresAt: new Date(NOW - 1000) }), changes({ expiresInMs: 600_000 }), NOW);

    expect(plan).toMatchObject({ kind: "changed", next: { generation: 5, placedGeneration: 2 }, becomesActive: true });
  });

  it("gives a disabled breakpoint whose time ran out a new generation when it is enabled, still expired", () => {
    const plan = planChange(
      fields({ enabled: false, expiresAt: new Date(NOW - 1000) }),
      changes({ enabled: true }),
      NOW,
    );

    expect(plan).toMatchObject({ kind: "changed", next: { generation: 5, placedGeneration: 2 }, becomesActive: false });
  });

  it("makes a breakpoint done by lowering its hit limit to its hits, under the same generation", () => {
    const plan = planChange(fields({ hits: 5 }), changes({ hitLimit: 5 }), NOW);

    expect(plan).toMatchObject({ kind: "changed", next: { generation: 4, hitLimit: 5 }, becomesActive: false });
  });

  it("makes a done breakpoint active by raising its hit limit, under the same generation", () => {
    const plan = planChange(fields({ hits: 100 }), changes({ hitLimit: 101 }), NOW);

    expect(plan).toMatchObject({ kind: "changed", next: { generation: 4 }, becomesActive: true });
  });
});
