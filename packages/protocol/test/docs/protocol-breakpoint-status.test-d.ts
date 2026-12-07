// The breakpoint-status example of docs/api/protocol.md, word for word below this comment: protocol.test.ts fails
// when the two differ, and `pnpm typecheck` compiles it through the package's own exports.

import { PROTOCOL_VERSION, type BreakpointStatus } from "@micafox/protocol";

export const status: BreakpointStatus = {
  version: PROTOCOL_VERSION,
  module: "debugger",
  type: "breakpointStatus",
  breakpointId: "bp-1",
  status: "active",
};
