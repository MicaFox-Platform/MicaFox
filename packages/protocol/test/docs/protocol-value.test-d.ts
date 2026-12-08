// The value example of docs/api/protocol.md, word for word below this comment: protocol.test.ts fails
// when the two differ, and `pnpm typecheck` compiles it through the package's own exports.

import type { Value } from "@micafox/protocol";

export const order: Value = {
  type: "object",
  className: "Order",
  properties: [{ name: "id", value: { type: "string", value: "o-17", length: 4 } }],
};
