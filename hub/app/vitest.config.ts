import { createVitestConfig } from "@micafox/configs/vitest";
import { readFileSync } from "node:fs";
import { defineProject, mergeConfig } from "vitest/config";

import { buildDefines, buildOf, conditionsOf } from "./src/conditions.js";

// The tests resolve and define what the build of EE does (src/conditions.ts); the tests of the built output need
// `pnpm build` first and run through `pnpm test:build`
const build = buildOf(process.env);
const { version } = JSON.parse(readFileSync(new URL("package.json", import.meta.url), "utf8")) as { version: string };

export default mergeConfig(
  createVitestConfig({ sourceCondition: "@micafox/source", conditions: conditionsOf(build) }),
  // A process that has run PGlite keeps about 1 GB, which it never gives back, so the projects that run it share two
  // workers, in a group of their own after the other projects (Vitest runs projects with other maxWorkers apart)
  defineProject({
    define: buildDefines(build, version),
    // A hub on pglite:memory boots PGlite: the slowest tests take about 2 s on a laptop and twice that on CI
    test: {
      exclude: ["test/e2e/build/**"],
      maxWorkers: 2,
      sequence: { groupOrder: 1 },
      testTimeout: 10_000,
      hookTimeout: 10_000,
    },
  }),
);
