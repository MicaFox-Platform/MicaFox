import { HttpProblem } from "@micafox/hub-core";
import { describe, expect, it } from "vitest";

import { decodeInstanceCursor, encodeInstanceCursor } from "../cursor.js";

describe("instance cursors", () => {
  it("gives back the instance it was made of", () => {
    expect(decodeInstanceCursor(encodeInstanceCursor("checkout-7d9f"))).toBe("checkout-7d9f");
  });

  it.each([
    ["text that is not base64url JSON", "%%%"],
    ["JSON of another shape", Buffer.from('{"id":"a"}').toString("base64url")],
    ["a cursor that would not survive the round trip", Buffer.from('{"instanceId":"a", "x":1}').toString("base64url")],
  ])("refuses %s with a validation problem", (_name, text) => {
    expect(() => decodeInstanceCursor(text)).toThrow(HttpProblem);
  });
});
