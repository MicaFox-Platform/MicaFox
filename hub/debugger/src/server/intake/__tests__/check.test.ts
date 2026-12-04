import { describe, expect, it } from "vitest";

import { checkStatus } from "../check.js";

const ID = "0b6f3a52-6a3e-4e55-9d0c-6f1c1d2b8a01";
const status = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  version: 1,
  module: "debugger",
  type: "breakpointStatus",
  breakpointId: `${ID}.2`,
  status: "active",
  ...overrides,
});

describe("checkStatus", () => {
  it("takes the wire id apart and keeps the status and message", () => {
    expect(checkStatus(status({ status: "error", message: "no code at line 42" }))).toEqual({
      breakpointId: ID,
      generation: 2,
      status: "error",
      message: "no code at line 42",
    });
  });

  it("keeps a status it does not know, for the API to show as unknown", () => {
    expect(checkStatus(status({ status: "paused" }))).toMatchObject({ status: "paused" });
  });

  it("cuts a message at 1024 characters", () => {
    const checked = checkStatus(status({ message: "x".repeat(5000) }));

    expect("message" in checked && checked.message).toHaveLength(1024);
  });

  it("does not cut a surrogate pair in two", () => {
    const message = `${"x".repeat(1023)}😀`;

    const checked = checkStatus(status({ message }));

    expect("message" in checked && checked.message).toBe("x".repeat(1023));
  });

  it.each([
    ["a status of no breakpoint id", status({ breakpointId: undefined })],
    ["a status of an empty status", status({ status: "" })],
    ["a message that is no status", { type: "snapshot" }],
    ["a text", "breakpointStatus"],
    ["an id of 100 characters", status({ breakpointId: "x".repeat(100) })],
  ])("drops %s as invalid", (_name, message) => {
    expect(checkStatus(message)).toEqual({ failure: "invalid" });
  });

  it.each(["bp-1.1", ID, `${ID}.0`, `${ID}.x`])("drops the id %s as malformed", (breakpointId) => {
    expect(checkStatus(status({ breakpointId }))).toEqual({ failure: "malformed-id" });
  });
});
