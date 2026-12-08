// The connector-status example of docs/api/protocol.md, word for word below this comment: protocol.test.ts fails
// when the two differ, and `pnpm typecheck` compiles it through the package's own exports.

import type { ConnectorStatus } from "@micafox/protocol";

export const canSend = (status: ConnectorStatus): boolean => status === "connected";
