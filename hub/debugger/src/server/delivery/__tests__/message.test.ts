import { describe, expect, it } from "vitest";

import { NOW, rowOf } from "../../../../test/breakpoints/breakpoint-row.js";
import { toBreakpointsMessage } from "../message.js";

const ANY = { service: "checkout", labels: { region: "eu" } };

const idsOf = (rows: Parameters<typeof toBreakpointsMessage>[0], instance = ANY): string[] =>
  toBreakpointsMessage(rows, instance, NOW).breakpoints.map((breakpoint) => breakpoint.id);

describe("toBreakpointsMessage", () => {
  it("lists a breakpoint with its wire id, place, limits and the time it has left", () => {
    const row = rowOf({ id: "0b6f3a52-6a3e-4e55-9d0c-6f1c1d2b8a01", generation: 3, limits: { maxDepth: 2 } });

    expect(toBreakpointsMessage([row], ANY, NOW)).toEqual({
      version: 1,
      module: "debugger",
      type: "breakpoints",
      breakpoints: [
        {
          id: "0b6f3a52-6a3e-4e55-9d0c-6f1c1d2b8a01.3",
          file: "src/orders/checkout.ts",
          line: 42,
          expiresInMs: 3_600_000,
          limits: { maxDepth: 2 },
        },
      ],
    });
  });

  it("caps the time left at 24 hours", () => {
    const row = rowOf({ expiresAt: new Date(NOW + 90_000_000) });

    expect(toBreakpointsMessage([row], ANY, NOW).breakpoints[0]?.expiresInMs).toBe(86_400_000);
  });

  it("lists oldest first, the id breaking a tie", () => {
    const old = rowOf({ id: "00000000-0000-4000-8000-000000000003", createdAt: new Date(NOW - 5000) });
    const tiedLow = rowOf({ id: "00000000-0000-4000-8000-000000000001", createdAt: new Date(NOW - 1000) });
    const tiedHigh = rowOf({ id: "00000000-0000-4000-8000-000000000002", createdAt: new Date(NOW - 1000) });

    expect(idsOf([tiedHigh, old, tiedLow])).toEqual([
      "00000000-0000-4000-8000-000000000003.1",
      "00000000-0000-4000-8000-000000000001.1",
      "00000000-0000-4000-8000-000000000002.1",
    ]);
  });

  it("leaves out the breakpoints that are expired, disabled or done", () => {
    const active = rowOf({ id: "00000000-0000-4000-8000-000000000001" });
    const expired = rowOf({ id: "00000000-0000-4000-8000-000000000002", expiresAt: new Date(NOW) });
    const disabled = rowOf({ id: "00000000-0000-4000-8000-000000000003", enabled: false });
    const done = rowOf({ id: "00000000-0000-4000-8000-000000000004", hits: 100 });

    expect(idsOf([expired, disabled, done, active])).toEqual(["00000000-0000-4000-8000-000000000001.1"]);
  });

  it("leaves out the breakpoints that aim at other instances", () => {
    const forCart = rowOf({ id: "00000000-0000-4000-8000-000000000001", service: "cart" });
    const forEu = rowOf({ id: "00000000-0000-4000-8000-000000000002", labels: { region: "eu" } });

    expect(idsOf([forCart, forEu])).toEqual(["00000000-0000-4000-8000-000000000002.1"]);
  });

  it("holds at most the 100 breakpoints an SDK takes", () => {
    const rows = Array.from({ length: 101 }, (_unused, index) =>
      rowOf({
        id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
        createdAt: new Date(NOW - 200_000 + index),
      }),
    );

    expect(toBreakpointsMessage(rows, ANY, NOW).breakpoints).toHaveLength(100);
  });
});
