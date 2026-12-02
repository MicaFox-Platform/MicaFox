import { PGlite } from "@electric-sql/pglite";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import type { TestProject } from "vitest/node";

import { buildPgliteSeed } from "../../src/server/db/index.js";
import { writeSeed } from "../../src/server/db/pglite/index.js";

declare module "vitest" {
  export interface ProvidedContext {
    /** A PGlite seed with hub-core's migrations run, built once per test run: `openTestDatabase({ migrated })`. */
    pgliteSeed: string;
    /** A PGlite seed of a new database with nothing in it, so a test database skips PGlite's 0.4 s initdb. */
    pgliteEmptySeed: string;
  }
}

// An initdb is the same for every database, so a test file that starts from this one gets an empty database in the
// 0.14 s it takes to load the seed instead of 0.45 s
const buildEmptySeed = async (file: string): Promise<void> => {
  const pglite = await PGlite.create();
  try {
    await writeSeed(pglite, file);
  } finally {
    await pglite.close();
  }
};

// A new PGlite loads a seed in 0.075 s as a tar and in 0.135 s as the `.tar.gz` it is shipped as, which is the time
// of unzipping 40 MB. The unzipping happens once per run here instead of once per database.
const unzipped = async (file: string): Promise<string> => {
  const tar = file.replace(/\.gz$/, "");
  await writeFile(tar, await promisify(gunzip)(await readFile(file)));
  return tar;
};

/**
 * Runs hub-core's migrations once, before any test file, into the seed that migrated test databases start from, so no
 * test runs them again on a new PGlite; next to it, the seed of an empty database for the tests that migrate it
 * themselves or need no migrated tables.
 */
export const setup = async (project: TestProject): Promise<() => Promise<void>> => {
  const folder = await mkdtemp(path.join(tmpdir(), "micafox-test-seed-"));
  const file = path.join(folder, "core.tar.gz");
  const emptyFile = path.join(folder, "empty.tar.gz");
  await Promise.all([buildPgliteSeed({ file }), buildEmptySeed(emptyFile)]);
  const [seed, emptySeed] = await Promise.all([unzipped(file), unzipped(emptyFile)]);
  project.provide("pgliteSeed", seed);
  project.provide("pgliteEmptySeed", emptySeed);
  return async () => {
    await rm(folder, { recursive: true, force: true });
  };
};
