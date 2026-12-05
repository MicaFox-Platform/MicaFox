import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { TestProject } from "vitest/node";

declare module "vitest" {
  export interface ProvidedContext {
    /** A PGlite seed with hub-core's and the debugger's migrations run, built once per test run. */
    pgliteSeed: string;
  }
}

const BUILD_SEED = path.join(import.meta.dirname, "build-seed.ts");
// The repository's root, where tsx is a dependency
const ROOT = path.resolve(import.meta.dirname, "../../..");
// A build takes seconds; a hung one fails the run with its output instead of stalling it
const BUILD_TIMEOUT_MS = 120_000;

/**
 * Runs the migrations once, before any test file, into the seed every test hub starts from; in a child process:
 * build-seed.ts says why.
 */
export const setup = async (project: TestProject): Promise<() => Promise<void>> => {
  const folder = await mkdtemp(path.join(tmpdir(), "micafox-debugger-seed-"));
  const remove = async (): Promise<void> => {
    await rm(folder, { recursive: true, force: true });
  };
  const file = path.join(folder, "debugger.tar.gz");
  try {
    await promisify(execFile)(process.execPath, ["--conditions=@micafox/source", "--import", "tsx", BUILD_SEED, file], {
      cwd: ROOT,
      timeout: BUILD_TIMEOUT_MS,
    });
  } catch (error) {
    await remove();
    throw error;
  }
  project.provide("pgliteSeed", file);
  return remove;
};
