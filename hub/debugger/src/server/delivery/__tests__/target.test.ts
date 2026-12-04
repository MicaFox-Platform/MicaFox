import { describe, expect, it } from "vitest";

import { matchesTarget } from "../target.js";

describe("matchesTarget", () => {
  it("aims at every instance when it names no service and no label", () => {
    expect(matchesTarget({ service: null, labels: {} }, { service: undefined, labels: { region: "eu" } })).toBe(true);
  });

  it("aims at the instances of its service only", () => {
    const target = { service: "cart", labels: {} };

    expect(matchesTarget(target, { service: "cart", labels: {} })).toBe(true);
    expect(matchesTarget(target, { service: "checkout", labels: {} })).toBe(false);
    expect(matchesTarget(target, { service: undefined, labels: {} })).toBe(false);
  });

  it("aims at the instances that hold every one of its labels with the same value", () => {
    const target = { service: null, labels: { region: "eu", tier: "web" } };

    expect(matchesTarget(target, { service: "cart", labels: { region: "eu", tier: "web", extra: "x" } })).toBe(true);
    expect(matchesTarget(target, { service: "cart", labels: { region: "eu" } })).toBe(false);
    expect(matchesTarget(target, { service: "cart", labels: { region: "us", tier: "web" } })).toBe(false);
  });

  it("does not take a label name from the prototype chain", () => {
    expect(matchesTarget({ service: null, labels: { toString: "x" } }, { service: "cart", labels: {} })).toBe(false);
  });
});
