// The snapshot example of docs/api/protocol.md, word for word below this comment: protocol.test.ts fails
// when the two differ, and `pnpm typecheck` compiles it through the package's own exports.

import type { Snapshot, Value } from "@micafox/protocol";

export const total = (snapshot: Snapshot): Value | undefined =>
  snapshot.variables.find((variable) => variable.name === "total")?.value;
