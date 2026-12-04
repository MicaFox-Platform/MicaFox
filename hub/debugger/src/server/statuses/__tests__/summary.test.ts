import { describe, expect, it } from "vitest";

import type { Answer } from "../answer.js";
import { summarize } from "../summary.js";

const answer = (status: Answer["status"]): Answer => ({
  status,
  message: undefined,
  current: true,
  atMs: 0,
});

describe("summarize", () => {
  it("counts the instances in each status, and none that has no answer yet", () => {
    const counts = summarize([
      answer("active"),
      answer("active"),
      answer("error"),
      answer("noAnswer"),
      answer("unknown"),
      undefined,
    ]);

    expect(counts).toEqual({ active: 2, error: 1, pending: 0, rateLimited: 0, expired: 0, unknown: 1, noAnswer: 1 });
  });
});
