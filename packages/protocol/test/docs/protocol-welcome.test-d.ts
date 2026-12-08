// The welcome example of docs/api/protocol.md, word for word below this comment: protocol.test.ts fails
// when the two differ, and `pnpm typecheck` compiles it through the package's own exports.

import { PROTOCOL_VERSION, type Welcome } from "@micafox/protocol";

export const welcome: Welcome = { version: PROTOCOL_VERSION, type: "welcome", modules: ["debugger"] };
