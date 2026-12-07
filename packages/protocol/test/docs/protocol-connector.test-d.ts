// The connector example of docs/api/protocol.md, word for word below this comment: protocol.test.ts fails
// when the two differ, and `pnpm typecheck` compiles it through the package's own exports.

import type { Connector } from "@micafox/protocol";

export const watch = (connector: Connector): (() => void) =>
  connector.onStatus((status) => {
    console.info("connector:", status);
  });
