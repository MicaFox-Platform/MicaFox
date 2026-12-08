// The message example of docs/api/protocol.md, word for word below this comment: protocol.test.ts fails
// when the two differ, and `pnpm typecheck` compiles it through the package's own exports.

import type { Message, Snapshot } from "@micafox/protocol";

export const isSnapshot = (message: Message): message is Snapshot =>
  "module" in message && message.module === "debugger" && message.type === "snapshot";
