// `pnpm lint:changed`, run by .github/scripts/lint-changed.sh: ESLint and Prettier on the files changed since a base
// commit only, then the folder check, and the workflow check when a workflow changed. Each test runs the script in a
// throwaway git repository with this repository's ESLint over a one-rule config.

import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { E2E_TEST_TIMEOUT_MS } from "../src/processes.js";
import { cleanEnv } from "./script-env/index.js";

const ROOT = path.join(import.meta.dirname, "..", "..", "..");
const SCRIPT = path.join(ROOT, ".github", "scripts", "lint-changed.sh");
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
const CLEAN = "export const value = 1;\n";
const LINT_ERROR = "export var value = 1;\n";

let repo: string;
let base: string;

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

const lintChanged = (): SpawnSyncReturns<string> =>
  spawnSync("bash", [SCRIPT, base], { cwd: repo, env: GIT_ENV, encoding: "utf8" });

// The files ESLint reported: its report starts each file's problems with the file's absolute path
const reportedFiles = (stdout: string): string[] =>
  stdout
    .split("\n")
    .filter((line) => line.startsWith("/"))
    .map((line) => path.basename(line))
    .toSorted();

beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), "micafox-lint-changed-"));
  git("init", "--quiet");
  write(".gitignore", "node_modules/\n");
  write("eslint.config.mjs", 'export default [{ rules: { "no-var": "error" } }];\n');
  // An error the base already holds: no file of the branch, so not this check's to report
  write("stale.js", LINT_ERROR);
  write("tracked.js", CLEAN);
  git("add", "--all");
  git("commit", "--quiet", "--message", "chore: start");
  base = git("rev-parse", "HEAD");
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

// Each test starts ESLint, which takes seconds while the rest of the tests keep every core busy
describe("lint-changed.sh", { timeout: E2E_TEST_TIMEOUT_MS }, () => {
  it("lints the files changed since the base, committed, uncommitted and untracked, and none other", () => {
    write("committed.js", LINT_ERROR);
    git("add", "committed.js");
    git("commit", "--quiet", "--message", "feat: add a file");
    write("tracked.js", LINT_ERROR);
    write("untracked.js", LINT_ERROR);

    const result = lintChanged();

    expect({ status: result.status, files: reportedFiles(result.stdout) }).toEqual({
      status: 1,
      files: ["committed.js", "tracked.js", "untracked.js"],
    });
  });

  it("passes with one line per check when the changed files are clean, whatever the others hold", () => {
    write("added.js", CLEAN);

    const result = lintChanged();

    expect({ status: result.status, stdout: result.stdout.trim().split("\n") }).toEqual({
      status: 0,
      stdout: ["✓ eslint and prettier, changed files: 1", "✓ folder structure"],
    });
  });

  it("lists a changed file that Prettier would rewrite", () => {
    write("unformatted.js", "export const value=1\n");

    const result = lintChanged();

    expect({ status: result.status, stdout: result.stdout.trim().split("\n") }).toEqual({
      status: 1,
      stdout: [
        "✗ prettier: these changed files are not formatted, pnpm verify:fix rewrites them",
        "  unformatted.js",
        "✓ folder structure",
      ],
    });
  });

  it("skips a file deleted since the base", () => {
    git("rm", "--quiet", "tracked.js");

    const result = lintChanged();

    expect({ status: result.status, stdout: result.stdout.trim().split("\n"), stderr: result.stderr }).toEqual({
      status: 0,
      stdout: ["✓ eslint and prettier, changed files: 0", "✓ folder structure"],
      stderr: "",
    });
  });

  it("skips a symbolic link, which Prettier refuses when given it by name", () => {
    symlinkSync("tracked.js", path.join(repo, "linked.js"));

    const result = lintChanged();

    expect({ status: result.status, stdout: result.stdout.trim().split("\n"), stderr: result.stderr }).toEqual({
      status: 0,
      stdout: ["✓ eslint and prettier, changed files: 0", "✓ folder structure"],
      stderr: "",
    });
  });

  it("checks how the workflows pin their actions when a workflow changed", () => {
    write(".github/workflows/ci.yml", "on: push\njobs:\n  job:\n    steps:\n      - uses: actions/checkout@v4\n");

    const result = lintChanged();

    expect({ status: result.status, stderr: result.stderr }).toEqual({
      status: 1,
      stderr: expect.stringContaining(".github/workflows/ci.yml") as unknown,
    });
  });
});
