// A breakpoint's id on the wire is `<breakpointId>.<generation>`: a new generation makes the SDK place it anew
const WIRE_ID = /^([\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})\.([1-9]\d{0,9})$/;
const MAX_GENERATION = 2_147_483_647;

/** The id the SDK is given for the breakpoint at `generation`. */
export const formatWireId = (breakpointId: string, generation: number): string =>
  `${breakpointId}.${String(generation)}`;

/** A wire id taken apart. */
export interface WireId {
  breakpointId: string;
  generation: number;
}

/** The parts of a wire id, or `undefined` for text that is not one the hub made: it holds no UUID and generation. */
export const parseWireId = (text: string): WireId | undefined => {
  const match = WIRE_ID.exec(text.toLowerCase());
  const generation = Number(match?.[2]);
  if (match?.[1] === undefined || generation > MAX_GENERATION) {
    return undefined;
  }
  return { breakpointId: match[1], generation };
};
