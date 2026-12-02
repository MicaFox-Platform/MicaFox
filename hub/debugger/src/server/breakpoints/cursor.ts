import { HttpProblem } from "@micafox/hub-core";

/** Where the last item of a page of breakpoints sat: newest first, then by id. */
export interface BreakpointCursor {
  createdAt: string;
  id: string;
}

const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

/** The opaque text of a cursor. */
export const encodeCursor = (cursor: BreakpointCursor): string =>
  Buffer.from(JSON.stringify({ createdAt: cursor.createdAt, id: cursor.id })).toString("base64url");

const isCursor = (value: unknown): value is BreakpointCursor => {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const { createdAt, id } = value as Record<string, unknown>;
  return (
    typeof createdAt === "string" && Number.isFinite(Date.parse(createdAt)) && typeof id === "string" && UUID.test(id)
  );
};

const invalidCursor = (): HttpProblem =>
  new HttpProblem("validation", {
    detail: "cursor: is not a cursor of this list",
    errors: [{ path: "/cursor", in: "query", message: "is not a cursor of this list" }],
  });

/** The cursor of `text`; 400 `validation` for one this hub did not make, or that would not survive the round trip. */
export const decodeCursor = (text: string): BreakpointCursor => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text, "base64url").toString());
  } catch {
    throw invalidCursor();
  }
  if (!isCursor(parsed) || encodeCursor(parsed) !== text) {
    throw invalidCursor();
  }
  return parsed;
};
