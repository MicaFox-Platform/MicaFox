import { createVitestConfig } from "@micafox/configs/vitest";
import { mergeConfig } from "vitest/config";

// The tests of the tooling, every test here but docker/'s, run by `pnpm test:tools`, a step of `pnpm verify` and of
// CI; the root config leaves this folder out, so `pnpm test` runs the product's tests only. As many files at once as
// a `pnpm test` runs, on every machine. docker/ needs Docker and runs through vitest.docker.config.ts only;
// mergeConfig() appends to the preset's excludes
export default mergeConfig(createVitestConfig({ sourceCondition: "@micafox/source" }), {
  test: { exclude: ["docker/**"], maxWorkers: 4 },
});
