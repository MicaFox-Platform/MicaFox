import { buildPgliteSeed } from "@micafox/hub-core";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { TestProject } from "vitest/node";

import { debuggerFeature } from "../../src/server/index.js";

declare module "vitest" {
  export interface ProvidedContext {
    /** A PGlite seed with hub-core's and the debugger's migrations run, built once per test run. */
    pgliteSeed: string;
  }
}

/** Runs the migrations once, before any test file, into the seed every test hub starts from. */
export const setup = async (project: TestProject): Promise<() => Promise<void>> => {
  const folder = await mkdtemp(path.join(tmpdir(), "micafox-debugger-seed-"));
  const file = path.join(folder, "debugger.tar.gz");
  await buildPgliteSeed({ file, packages: [{ name: "debugger", migrations: debuggerFeature.migrations ?? [] }] });
  project.provide("pgliteSeed", file);
  return async () => {
    await rm(folder, { recursive: true, force: true });
  };
};
