import { describe, expect, it } from "vitest";

import { decodeCursor, encodeCursor } from "../cursor.js";

const CURSOR = { createdAt: "2026-11-20T10:02:00.000Z", id: "6f1c2d9e-0b7a-4c4e-9b0a-2f6d1e0c9a11" };

const encoded = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString("base64url");

describe("the breakpoint list's cursor", () => {
  it("reads back the cursor it wrote", () => {
    expect(decodeCursor(encodeCursor(CURSOR))).toEqual(CURSOR);
  });

  it.each([
    ["text that is not JSON", Buffer.from("not json").toString("base64url")],
    ["an id that is not a UUID", encoded({ ...CURSOR, id: "1 or 1=1" })],
    ["a time that is not one", encoded({ ...CURSOR, createdAt: "yesterday" })],
    ["fields in another order", encoded({ id: CURSOR.id, createdAt: CURSOR.createdAt })],
    ["a field more", encoded({ ...CURSOR, rank: 1 })],
  ])("answers 400 validation to %s", (_case, text) => {
    expect(() => decodeCursor(text)).toThrow(expect.objectContaining({ problem: "validation" }));
  });
});
