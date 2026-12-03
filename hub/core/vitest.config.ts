import { createVitestConfig } from "@micafox/configs/vitest";
import { defineProject, mergeConfig } from "vitest/config";

export default mergeConfig(
  // Workspace packages such as @micafox/protocol load from their sources, so no test needs a build first
  createVitestConfig({ sourceCondition: "@micafox/source" }),
  // A test that starts a hub or a database boots PGlite, a Postgres compiled to WASM: the slowest take about 2 s on a
  // laptop and twice that on a CI runner, so 10 s fails a hung test, never a slow one
  // hub-core's migrations run once into a seed that migrated test databases start from: test/db/pglite-seed-setup.ts
  // A process that has run PGlite keeps about 1 GB, which it never gives back, so the projects that run it share two
  // workers, in a group of their own after the other projects (Vitest runs projects with other maxWorkers apart)
  defineProject({
    test: {
      maxWorkers: 2,
      sequence: { groupOrder: 1 },
      testTimeout: 10_000,
      hookTimeout: 10_000,
      globalSetup: ["./test/db/pglite-seed-setup.ts"],
    },
  }),
);
