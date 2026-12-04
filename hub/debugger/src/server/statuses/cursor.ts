import { HttpProblem } from "@micafox/hub-core";

/** The opaque text of a cursor: the instance the last item of a page had, as the list is ordered by instance. */
export const encodeInstanceCursor = (instanceId: string): string =>
  Buffer.from(JSON.stringify({ instanceId })).toString("base64url");

const invalidCursor = (): HttpProblem =>
  new HttpProblem("validation", {
    detail: "cursor: is not a cursor of this list",
    errors: [{ path: "/cursor", in: "query", message: "is not a cursor of this list" }],
  });

/** The instance of a cursor `text`; 400 `validation` for one this hub did not make. */
export const decodeInstanceCursor = (text: string): string => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(text, "base64url").toString());
  } catch {
    throw invalidCursor();
  }
  const instanceId =
    typeof parsed === "object" && parsed !== null ? (parsed as { instanceId?: unknown }).instanceId : undefined;
  if (typeof instanceId !== "string" || encodeInstanceCursor(instanceId) !== text) {
    throw invalidCursor();
  }
  return instanceId;
};
