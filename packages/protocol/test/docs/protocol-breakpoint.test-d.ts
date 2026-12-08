// The breakpoint example of docs/api/protocol.md, word for word below this comment: protocol.test.ts fails
// when the two differ, and `pnpm typecheck` compiles it through the package's own exports.

import type { Breakpoint } from "@micafox/protocol";

export const breakpoint: Breakpoint = {
  id: "bp-1",
  file: "src/orders/checkout.ts",
  line: 42,
  expiresInMs: 3_600_000,
  limits: { maxDepth: 2 },
};
