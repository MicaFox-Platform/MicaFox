// The stack-frame example of docs/api/protocol.md, word for word below this comment: protocol.test.ts fails
// when the two differ, and `pnpm typecheck` compiles it through the package's own exports.

import type { StackFrame } from "@micafox/protocol";

export const where = (frame: StackFrame): string => `${frame.file}:${String(frame.line)}`;
