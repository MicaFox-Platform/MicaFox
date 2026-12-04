import { describe, expect, it } from "vitest";

import { formatWireId, parseWireId } from "../wire-id.js";

const ID = "0b6f3a52-6a3e-4e55-9d0c-6f1c1d2b8a01";

describe("wire ids", () => {
  it("joins a breakpoint's id and its generation", () => {
    expect(formatWireId(ID, 3)).toBe(`${ID}.3`);
  });

  it("takes an id the hub made apart again", () => {
    expect(parseWireId(formatWireId(ID, 12))).toEqual({ breakpointId: ID, generation: 12 });
  });

  it("reads an id in capitals as the lowercase breakpoint it names", () => {
    expect(parseWireId(`${ID.toUpperCase()}.1`)).toEqual({ breakpointId: ID, generation: 1 });
  });

  it.each([
    ["no generation", ID],
    ["generation 0", `${ID}.0`],
    ["a leading zero", `${ID}.01`],
    ["a generation past 31 bits", `${ID}.2147483648`],
    ["a text that is no UUID", "bp-1.1"],
    ["more after the generation", `${ID}.1.2`],
    ["an empty text", ""],
  ])("refuses %s", (_name, text) => {
    expect(parseWireId(text)).toBeUndefined();
  });
});
