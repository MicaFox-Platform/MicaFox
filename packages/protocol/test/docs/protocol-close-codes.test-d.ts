// The close-codes example of docs/api/protocol.md, word for word below this comment: protocol.test.ts fails
// when the two differ, and `pnpm typecheck` compiles it through the package's own exports.

import { CLOSE_CODES } from "@micafox/protocol";

export const isRejected = (code: number): boolean => Object.values<number>(CLOSE_CODES).includes(code);
