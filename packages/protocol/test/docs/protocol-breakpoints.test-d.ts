// The breakpoints example of docs/api/protocol.md, word for word below this comment: protocol.test.ts fails
// when the two differ, and `pnpm typecheck` compiles it through the package's own exports.

import { PROTOCOL_VERSION, type Breakpoints } from "@micafox/protocol";

export const breakpoints: Breakpoints = {
  version: PROTOCOL_VERSION,
  module: "debugger",
  type: "breakpoints",
  breakpoints: [{ id: "bp-1", file: "src/orders/checkout.ts", line: 42, expiresInMs: 3_600_000 }],
};
