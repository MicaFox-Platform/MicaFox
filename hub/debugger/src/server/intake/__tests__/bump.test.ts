import { describe, expect, it } from "vitest";

import { shouldBump } from "../bump.js";
import type { BumpInput } from "../bump.js";

const NOW = 1_000_000;
const input = (overrides: Partial<BumpInput> = {}): BumpInput => ({
  status: "expired",
  statusGeneration: 3,
  breakpoint: { generation: 3, expiresAt: new Date(NOW + 60_000) },
  nowMs: NOW,
  lastBumpMs: undefined,
  ...overrides,
});

describe("shouldBump", () => {
  it("bumps when the SDK expired the current generation and the hub has time left", () => {
    expect(shouldBump(input())).toBe(true);
  });

  it.each([
    ["another status", { status: "active" }],
    ["an earlier generation", { statusGeneration: 2 }],
    ["5 s left", { breakpoint: { generation: 3, expiresAt: new Date(NOW + 5000) } }],
    ["a breakpoint already out of time", { breakpoint: { generation: 3, expiresAt: new Date(NOW - 1) } }],
    ["a bump 29.999 s ago", { lastBumpMs: NOW - 29_999 }],
  ])("does not bump for %s", (_name, overrides) => {
    expect(shouldBump(input(overrides))).toBe(false);
  });

  it("bumps again 30 s after the last bump", () => {
    expect(shouldBump(input({ lastBumpMs: NOW - 30_000 }))).toBe(true);
  });

  it("bumps with just over 5 s left", () => {
    expect(shouldBump(input({ breakpoint: { generation: 3, expiresAt: new Date(NOW + 5001) } }))).toBe(true);
  });
});
