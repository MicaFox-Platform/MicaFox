// The variable example of docs/api/protocol.md, word for word below this comment: protocol.test.ts fails
// when the two differ, and `pnpm typecheck` compiles it through the package's own exports.

import type { Variable } from "@micafox/protocol";

export const names = (variables: Variable[]): string[] => variables.map((variable) => variable.name);
