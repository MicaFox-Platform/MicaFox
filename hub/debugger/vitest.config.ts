import { createVitestConfig } from "@micafox/configs/vitest";
import { defineProject, mergeConfig } from "vitest/config";

export default mergeConfig(
  // Workspace packages such as @micafox/hub-core load from their sources, so no test needs a build first
  createVitestConfig({ sourceCondition: "@micafox/source" }),
  // Each test hub boots PGlite, about 3 s on a CI runner beside other test files; the migrations run once into a
  // seed it starts from: test/server/pglite-seed-setup.ts
  defineProject({
    test: { testTimeout: 20_000, hookTimeout: 20_000, globalSetup: ["./test/server/pglite-seed-setup.ts"] },
  }),
);
