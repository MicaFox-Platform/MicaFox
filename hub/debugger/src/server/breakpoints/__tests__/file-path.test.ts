import { describe, expect, it } from "vitest";

import { normalizeFile } from "../file-path.js";

describe("normalizeFile", () => {
  it.each([
    ["src/a.ts", "src/a.ts"],
    ["./src/a.ts", "src/a.ts"],
    ["//src/a.ts", "src/a.ts"],
    ["././/src/./a.ts", "src/./a.ts"],
    ["../src/a.ts", "../src/a.ts"],
  ])("keeps %s as %s", (raw, kept) => {
    expect(normalizeFile(raw)).toBe(kept);
  });

  it("keeps a path of 1024 characters once ./ is removed", () => {
    expect(normalizeFile(`./${"a".repeat(1024)}`)).toHaveLength(1024);
  });

  it.each([["./"], ["/"], ["./././"], ["a".repeat(1025)]])("refuses %s", (raw) => {
    expect(normalizeFile(raw)).toBeUndefined();
  });
});
