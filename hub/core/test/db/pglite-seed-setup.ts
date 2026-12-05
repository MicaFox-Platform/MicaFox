import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    /** A PGlite seed with hub-core's migrations run, built once per test run: `openTestDatabase({ migrated })`. */
    pgliteSeed: string;
    /** A PGlite seed of a new database with nothing in it, so a test database skips PGlite's 0.4 s initdb. */
    pgliteEmptySeed: string;
  }
}

const BUILD_SEEDS = path.join(import.meta.dirname, "build-seeds.ts");
// The repository's root, where tsx is a dependency
const ROOT = path.resolve(import.meta.dirname, "../../..");
// A build takes seconds; a hung one fails the run with its output instead of stalling it
const BUILD_TIMEOUT_MS = 120_000;

/**
 * Runs hub-core's migrations once, before any test file, into the seed that migrated test databases start from, so no
 * test runs them again on a new PGlite; next to it, the seed of an empty database for the tests that migrate it
 * themselves or need no migrated tables. Both are built in a child process: build-seeds.ts says why.
 */
export const setup = async (project: TestProject): Promise<() => Promise<void>> => {
  const folder = await mkdtemp(path.join(tmpdir(), "micafox-test-seed-"));
  const remove = async (): Promise<void> => {
    await rm(folder, { recursive: true, force: true });
  };
  const file = path.join(folder, "core.tar.gz");
  const emptyFile = path.join(folder, "empty.tar.gz");
  try {
    await promisify(execFile)(
      process.execPath,
      ["--conditions=@micafox/source", "--import", "tsx", BUILD_SEEDS, file, emptyFile],
      { cwd: ROOT, timeout: BUILD_TIMEOUT_MS },
    );
  } catch (error) {
    await remove();
    throw error;
  }
  project.provide("pgliteSeed", file.replace(/\.gz$/, ""));
  project.provide("pgliteEmptySeed", emptyFile.replace(/\.gz$/, ""));
  return remove;
};
