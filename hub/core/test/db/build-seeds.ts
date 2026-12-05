// The seeds of hub-core's test databases, built by pglite-seed-setup.ts in a process of its own:
// `node --conditions=@micafox/source --import tsx build-seeds.ts <seed.tar.gz> <empty-seed.tar.gz>`. A process keeps
// the memory PGlite took, about 1 GB here, until it ends, and Vitest's own process, where a global setup runs, lives as
// long as the test run. Each seed is written as `.tar.gz` and unzipped next to it as `.tar`.

import { PGlite } from "@electric-sql/pglite";
import { readFile, writeFile } from "node:fs/promises";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";

import { buildPgliteSeed } from "../../src/server/db/index.js";
import { writeSeed } from "../../src/server/db/pglite/index.js";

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
const unzip = async (file: string): Promise<void> => {
  await writeFile(file.replace(/\.gz$/, ""), await promisify(gunzip)(await readFile(file)));
};

const main = async (file: string, emptyFile: string): Promise<void> => {
  await Promise.all([buildPgliteSeed({ file }), buildEmptySeed(emptyFile)]);
  await Promise.all([unzip(file), unzip(emptyFile)]);
};

const [file, emptyFile] = process.argv.slice(2);
if (file === undefined || emptyFile === undefined) {
  throw new Error("usage: build-seeds.ts <seed.tar.gz> <empty-seed.tar.gz>");
}
await main(file, emptyFile);
