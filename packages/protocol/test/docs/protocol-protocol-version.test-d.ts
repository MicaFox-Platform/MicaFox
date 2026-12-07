// The protocol-version example of docs/api/protocol.md, word for word below this comment: protocol.test.ts fails
// when the two differ, and `pnpm typecheck` compiles it through the package's own exports.

import { PROTOCOL_VERSION } from "@micafox/protocol";

export const speaksSameVersion = (version: number): boolean => version === PROTOCOL_VERSION;
