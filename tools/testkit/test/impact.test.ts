// The importers of .claude/scripts/impact.sh, the blast radius /task and the `impact` agent work from: the files
// outside the diff that import a changed source file. Each test commits a fixture tree into a throwaway git
// repository, changes some of it and runs the script against the first commit.

import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { E2E_TEST_TIMEOUT_MS } from "../src/processes.js";
import { cleanEnv } from "./script-env/index.js";

const ROOT = path.join(import.meta.dirname, "..", "..", "..");
const SCRIPT = path.join(ROOT, ".claude", "scripts", "impact.sh");
const SRC = "packages/app/src";
const IMPORTERS = "changed source files imported from outside the diff";
// The report an agent reads whole: about 4k tokens. The largest branch so far, "feat: send breakpoints to SDKs and
// take in their statuses", reports 7 KB now and reported 250 KB when importers were matched by file name
const MAX_REPORT_BYTES = 16 * 1024;
// The fixture repository has no git identity of its own
const GIT_ENV: NodeJS.ProcessEnv = {
  ...cleanEnv(),
  ...Object.fromEntries([
    ["GIT_AUTHOR_NAME", "Test"],
    ["GIT_AUTHOR_EMAIL", "test@example.com"],
    ["GIT_COMMITTER_NAME", "Test"],
    ["GIT_COMMITTER_EMAIL", "test@example.com"],
  ]),
};

let repo: string;

const git = (...args: string[]): string => {
  const result = spawnSync("git", args, { cwd: repo, env: GIT_ENV, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  }
  return result.stdout.trim();
};

const write = (file: string, text: string): void => {
  const target = path.join(repo, file);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, text);
};

const importing = (specifier: string): string =>
  `import { value } from "${specifier}";\n\nexport const used = value;\n`;
const MODULE = "export const value = 1;\n";
const CHANGED_MODULE = "export const value = 2;\n";

/** Commits `before`, writes `after` over it and runs the script against that commit. */
const impactOf = (before: Record<string, string>, after: Record<string, string>): SpawnSyncReturns<string> => {
  for (const [file, text] of Object.entries(before)) {
    write(file, text);
  }
  git("add", "--all");
  git("commit", "--quiet", "--message", "chore: start");
  const base = git("rev-parse", "HEAD");
  for (const [file, text] of Object.entries(after)) {
    write(file, text);
  }
  return spawnSync("bash", [SCRIPT, base], { cwd: repo, env: GIT_ENV, encoding: "utf8" });
};

// The items of one section of the report: the indented lines under the header that starts with `title`
const section = (stdout: string, title: string): string[] => {
  const lines = stdout.split("\n");
  const rest = lines.slice(lines.findIndex((line) => line.startsWith(title)) + 1);
  const end = rest.findIndex((line) => !line.startsWith("  "));
  return end === -1 ? rest : rest.slice(0, end);
};

const entry = (file: string, text: string): [string, string] => [file, text];

// `<prefix>-0.ts` to `<prefix>-<count - 1>.ts`
const numbered = (prefix: string, count: number): string[] =>
  Array.from({ length: count }, (_, index) => `${prefix}-${String(index)}.ts`);

const importers = (files: string[], specifier: string): Array<[string, string]> =>
  files.map((file) => entry(file, importing(specifier)));

// A branch shaped like the largest so far: 85 changed files, 40 of them sources and 11 of those a component's
// index.ts with 15 importers and 10 test helpers outside the diff, in a tree where 200 more files import an index.js
const largestBranch = (): { before: Record<string, string>; after: Record<string, string> } => {
  const components = Array.from({ length: 40 }, (_, index) => `c${String(index)}`);
  const sources = components.map((name, index) => `${SRC}/${name}/${index < 11 ? "index" : "part"}.ts`);
  const tests = components.map((name) => `${SRC}/${name}/__tests__/${name}.test.ts`);
  const docs = Array.from({ length: 5 }, (_, index) => `docs/doc-${String(index)}.md`);
  const changed = [...sources, ...tests, ...docs];
  const fanIn = components
    .slice(0, 11)
    .flatMap((name) => [
      ...importers(numbered(`${SRC}/users/${name}`, 15), `../${name}/index.js`),
      ...importers(numbered(`packages/app/test/${name}`, 10), `../src/${name}/index.js`),
    ]);
  const others = Array.from({ length: 100 }, (_, index) => `o${String(index)}`).flatMap((name) => [
    entry(`${SRC}/${name}/index.ts`, MODULE),
    ...importers(numbered(`${SRC}/${name}-user`, 2), `./${name}/index.js`),
  ]);
  return {
    before: Object.fromEntries([...fanIn, ...others, ...changed.map((file) => entry(file, MODULE))]),
    after: Object.fromEntries(changed.map((file) => entry(file, CHANGED_MODULE))),
  };
};

beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), "micafox-impact-"));
  git("init", "--quiet");
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

// Each test starts git and pnpm, which take seconds while the rest of the tests keep every core busy
describe("impact.sh importers", { timeout: E2E_TEST_TIMEOUT_MS }, () => {
  it("lists the files outside the diff that import a changed source by its path and counts its tests", () => {
    const result = impactOf(
      {
        [`${SRC}/orders/index.ts`]: MODULE,
        [`${SRC}/checkout.ts`]: importing("./orders/index.js"),
        [`${SRC}/cart.ts`]: importing("./orders/index.js"),
        [`${SRC}/orders/__tests__/index.test.ts`]: importing("../index.js"),
        ["packages/app/test/orders/fixtures.ts"]: importing("../../src/orders/index.js"),
      },
      { [`${SRC}/orders/index.ts`]: CHANGED_MODULE, [`${SRC}/cart.ts`]: `${importing("./orders/index.js")}\n` },
    );

    expect(section(result.stdout, IMPORTERS)).toEqual([
      `  ${SRC}/orders/index.ts ← 1 files, 2 tests`,
      `    ${SRC}/checkout.ts`,
    ]);
  });

  it("never takes an import of another module with the same file name for an importer", () => {
    const result = impactOf(
      {
        [`${SRC}/orders/index.ts`]: MODULE,
        [`${SRC}/users/index.ts`]: MODULE,
        [`${SRC}/profile.ts`]: importing("./users/index.js"),
      },
      { [`${SRC}/orders/index.ts`]: CHANGED_MODULE },
    );

    expect(section(result.stdout, IMPORTERS)).toEqual(["  none"]);
  });

  it("resolves the imports of a file at the root of the repository", () => {
    const result = impactOf(
      { [`${SRC}/clock.ts`]: MODULE, "setup.ts": importing(`./${SRC}/clock.js`) },
      { [`${SRC}/clock.ts`]: CHANGED_MODULE },
    );

    expect(section(result.stdout, IMPORTERS)).toEqual([`  ${SRC}/clock.ts ← 1 files, 0 tests`, "    setup.ts"]);
  });

  it("lists 10 importers of one changed source and counts the others", () => {
    const result = impactOf(
      {
        [`${SRC}/clock.ts`]: MODULE,
        ...Object.fromEntries(importers(numbered(`${SRC}/users/user`, 12), "../clock.js")),
      },
      { [`${SRC}/clock.ts`]: CHANGED_MODULE },
    );

    const lines = section(result.stdout, IMPORTERS);
    expect({ header: lines[0], listed: lines.length - 2, rest: lines.at(-1) }).toEqual({
      header: `  ${SRC}/clock.ts ← 12 files, 0 tests`,
      listed: 10,
      rest: "    … and 2 more",
    });
  });

  it(`keeps the report of a branch as large as the largest so far under ${String(MAX_REPORT_BYTES)} bytes`, () => {
    const { before, after } = largestBranch();

    const result = impactOf(before, after);

    expect(result.status).toBe(0);
    expect(Buffer.byteLength(result.stdout)).toBeLessThan(MAX_REPORT_BYTES);
  });
});
