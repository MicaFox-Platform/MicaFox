import { describe, expect, it } from "vitest";

import { answerOf, nameOf } from "../answer.js";

const PLACEMENT = { generation: 3, placedGeneration: 2 };
const saved = (generation: number, status = "active") => ({
  status,
  message: undefined,
  generation,
  updatedAtMs: 5000,
});

describe("nameOf", () => {
  it.each(["pending", "active", "rateLimited", "expired", "error"])("keeps the known status %s", (status) => {
    expect(nameOf(status)).toBe(status);
  });

  it("shows a status the hub does not know as unknown", () => {
    expect(nameOf("paused")).toBe("unknown");
  });
});

describe("answerOf", () => {
  it("is the status for the current generation", () => {
    expect(answerOf({ breakpoint: PLACEMENT, stored: saved(3, "error"), sentAtMs: 0, nowMs: 100_000 })).toEqual({
      status: "error",
      message: undefined,
      current: true,
      atMs: 5000,
    });
  });

  it("is no answer once 10 s have passed since the list was sent with none for the current generation", () => {
    const answer = answerOf({ breakpoint: PLACEMENT, stored: saved(2), sentAtMs: 1000, nowMs: 11_000 });

    expect(answer).toEqual({ status: "noAnswer", message: undefined, current: true, atMs: 1000 });
  });

  it("is no answer for an instance that never answered, 10 s after its list", () => {
    expect(answerOf({ breakpoint: PLACEMENT, stored: undefined, sentAtMs: 1000, nowMs: 11_000 })?.status).toBe(
      "noAnswer",
    );
  });

  it("is still the status of an earlier generation within the 10 s", () => {
    const answer = answerOf({ breakpoint: PLACEMENT, stored: saved(2, "pending"), sentAtMs: 1000, nowMs: 10_999 });

    expect(answer?.status).toBe("pending");
  });

  it("marks a status from before the breakpoint was placed anew as not current", () => {
    const answer = answerOf({ breakpoint: PLACEMENT, stored: saved(1), sentAtMs: 1000, nowMs: 2000 });

    expect(answer?.current).toBe(false);
  });

  it("is nothing while an instance has no status and may still answer", () => {
    expect(answerOf({ breakpoint: PLACEMENT, stored: undefined, sentAtMs: 1000, nowMs: 10_999 })).toBeUndefined();
  });

  it("is nothing for an instance whose list time is unknown and that has no status", () => {
    expect(answerOf({ breakpoint: PLACEMENT, stored: undefined, sentAtMs: undefined, nowMs: 99_000 })).toBeUndefined();
  });
});
