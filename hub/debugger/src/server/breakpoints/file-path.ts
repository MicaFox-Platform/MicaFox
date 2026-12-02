import { MAX_FILE_LENGTH } from "../../schema/index.js";

// Every leading `./` and `/`, however many: `.//./src/a.ts` is `src/a.ts`
const LEADING_DOTS_AND_SLASHES = /^(?:\.?\/)+/;

/** A prefix of `file` as the list filters by it, in the form the hub keeps paths; empty matches every path. */
export const normalizePrefix = (raw: string): string => raw.replace(LEADING_DOTS_AND_SLASHES, "");

/**
 * The repository path of a breakpoint as the hub keeps it: without `./` or a leading `/`, at most 1024 characters.
 * `undefined` when nothing is left or the rest is too long.
 */
export const normalizeFile = (raw: string): string | undefined => {
  const file = normalizePrefix(raw);
  return file.length === 0 || file.length > MAX_FILE_LENGTH ? undefined : file;
};
