// The seed of the debugger's test hubs, built by pglite-seed-setup.ts in a process of its own:
// `node --conditions=@micafox/source --import tsx build-seed.ts <seed.tar.gz>`. A process keeps the memory PGlite
// took until it ends, and Vitest's own process, where a global setup runs, lives as long as the test run.

import { buildPgliteSeed } from "@micafox/hub-core";

import { debuggerFeature } from "../../src/server/index.js";

const [file] = process.argv.slice(2);
if (file === undefined) {
  throw new Error("usage: build-seed.ts <seed.tar.gz>");
}
await buildPgliteSeed({ file, packages: [{ name: "debugger", migrations: debuggerFeature.migrations ?? [] }] });
