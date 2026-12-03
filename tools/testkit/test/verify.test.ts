// `pnpm verify` and `pnpm verify:brief`, run by .github/scripts/verify.sh over the `verifyLanes` of package.json, and
// the ESLint cache of `pnpm lint`. Each verify test runs the script in a throwaway git repository whose steps are small
// shell commands, with its node_modules/ ignored as in this repository.

import { spawn, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { E2E_TEST_TIMEOUT_MS } from "../src/processes.js";
import { cleanEnv } from "./script-env/index.js";

const ROOT = path.join(import.meta.dirname, "..", "..", "..");
const SCRIPT = path.join(ROOT, ".github", "scripts", "verify.sh");
const CACHE_SCRIPT = path.join(ROOT, ".github", "scripts", "verify-cache.sh");
const ESLINT = path.join(ROOT, "node_modules", ".bin", "eslint");
// The developer's git config may sign commits or lack an identity; the fixture repository must not depend on it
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

const git = (...args: string[]): void => {
  const result = spawnSync("git", args, { cwd: repo, env: GIT_ENV, encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  }
};

/** Commits a package.json with these `verifyLanes` and scripts. */
const createProject = (verifyLanes: unknown, scripts: Record<string, string>): void => {
  const manifest = { name: "fixture", private: true, scripts, verifyLanes };
  writeFileSync(path.join(repo, "package.json"), JSON.stringify(manifest));
  git("add", "--all");
  git("commit", "--quiet", "--message", "chore: start");
};

const verify = (...args: string[]): SpawnSyncReturns<string> =>
  spawnSync("bash", [SCRIPT, ...args], { cwd: repo, env: GIT_ENV, encoding: "utf8" });

const isTreeGreen = (): boolean => spawnSync("bash", [CACHE_SCRIPT, "check"], { cwd: repo, env: GIT_ENV }).status === 0;

/** Whether a process with this id still runs. */
const isRunning = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    // ESRCH: no such process
    return false;
  }
};

// The full report shows each step's time, which depends on the machine
const withoutTimes = (stdout: string): string[] =>
  stdout
    .replaceAll(/ \(\d+ s\)$/gm, " (N s)")
    .trim()
    .split("\n");

// The report without the lines that show a step started, which a poll of the other lane may print at any time
const endsOnly = (stdout: string): string[] => withoutTimes(stdout).filter((line) => !line.startsWith("▶ "));

// A command printing `count` numbered lines, then failing
const failWithLines = (count: number): string => `seq 1 ${String(count)} && exit 1`;

// A command that waits up to 5 s for a file another step creates, and fails when it never comes
const waitFor = (file: string): string =>
  `i=0; until [ -f ${file} ] || [ $i -ge 50 ]; do sleep 0.1; i=$((i + 1)); done; [ -f ${file} ]`;

beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), "micafox-verify-"));
  git("init", "--quiet");
  writeFileSync(path.join(repo, ".gitignore"), "node_modules/\n");
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

// Each test starts pnpm, which takes seconds while the rest of `pnpm test` keeps every core busy
describe("verify.sh --brief", { timeout: E2E_TEST_TIMEOUT_MS }, () => {
  it("prints one line per green step, exits 0 and records the tree as green", () => {
    createProject([["one", "two"], ["three"]], { one: "echo 1", two: "echo 2", three: "echo 3" });

    const result = verify("--brief");

    // Each step is reported when it ends, so the lanes' order depends on which ends first
    expect({
      status: result.status,
      report: result.stdout.split("\n").slice(0, 3).toSorted(),
      green: isTreeGreen(),
    }).toEqual({
      status: 0,
      report: ["✓ one", "✓ three", "✓ two"],
      green: true,
    });
  });

  it("prints only the test count and the coverage totals of a green test:coverage", () => {
    createProject([["test:coverage"]], {
      "test:coverage": String.raw`printf ' RUN  v4\n      Tests  3 passed (3)\nStatements   : 90%% ( 9/10 )\nBranches     : 80%% ( 4/5 )\n'`,
    });

    const result = verify("--brief");

    expect(result.stdout.split("\n").slice(0, 3)).toEqual([
      "✓ test:coverage: Tests 3 passed (3)",
      "  Statements   : 90% ( 9/10 )",
      "  Branches     : 80% ( 4/5 )",
    ]);
  });

  it("prints only the start and the end of a long failing step", () => {
    createProject([["bad"]], { bad: failWithLines(100) });

    const report = verify("--brief").stdout.trim().split("\n");

    expect([report.slice(0, 2), report.slice(-5)]).toEqual([
      ["✗ bad", "1"],
      ["40", "… 57 more lines; run pnpm bad for all of them", "98", "99", "100"],
    ]);
  });
});

describe("verify.sh", { timeout: E2E_TEST_TIMEOUT_MS }, () => {
  it("prints the start, the time and all the output of every step", () => {
    createProject([["good", "bad"]], { good: "echo fine", bad: failWithLines(100) });

    const report = withoutTimes(verify().stdout);

    expect({ length: report.length, start: report.slice(0, 6) }).toEqual({
      length: 105,
      start: ["▶ good", "✓ good (N s)", "fine", "▶ bad", "✗ bad (N s)", "1"],
    });
  });

  it("prints a step's report as soon as it ends, while the next step still runs", async () => {
    createProject([["first", "second"]], { first: "echo 1", second: waitFor("go") });
    const run = spawn("bash", [SCRIPT], { cwd: repo, env: GIT_ENV, stdio: ["ignore", "pipe", "ignore"] });
    let stdout = "";
    run.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    const exited = new Promise<number | null>((resolve) => run.on("exit", resolve));
    const early = await vi.waitFor(
      () => {
        expect(stdout).toContain("▶ second");
        return withoutTimes(stdout);
      },
      { timeout: 5000 },
    );

    writeFileSync(path.join(repo, "go"), "");

    expect({ early, status: await exited }).toEqual({
      early: ["▶ first", "✓ first (N s)", "1", "▶ second"],
      status: 0,
    });
  });

  it("runs the lanes at the same time", () => {
    createProject([["waits"], ["marks"]], { waits: waitFor("marker"), marks: "touch marker" });

    const result = verify();

    expect(result.status).toBe(0);
  });

  it("exits 1, shows the output of the failing parallel step and records nothing when one step fails", () => {
    // `bad` fails only after `good` passed, so the report does not depend on which lane ends first
    createProject([["good"], ["bad"]], {
      good: "echo fine; touch good-done",
      bad: `${waitFor("good-done")}; echo broken >&2; exit 1`,
    });

    const result = verify();

    expect({ status: result.status, report: endsOnly(result.stdout).slice(0, 4), green: isTreeGreen() }).toEqual({
      status: 1,
      report: ["✓ good (N s)", "fine", "✗ bad (N s)", "broken"],
      green: false,
    });
  });

  it("stops the other lane at the first failure instead of waiting for it", () => {
    createProject([["bad"], ["slow"]], { bad: "exit 1", slow: "sleep 60" });

    const result = verify();

    expect({ status: result.status, report: endsOnly(result.stdout).slice(0, 2) }).toEqual({
      status: 1,
      report: ["✗ bad (N s)", "– slow (stopped)"],
    });
  });

  it("does not run the next step of a lane after a failure", () => {
    createProject([["bad", "after"]], { bad: "exit 1", after: "touch ran" });

    verify();

    expect(existsSync(path.join(repo, "ran"))).toBe(false);
  });

  it("stops every lane with the processes it started when it is terminated", async () => {
    createProject([["slow"]], { slow: "echo $$ > slow.pid; exec sleep 60" });
    const run = spawn("bash", [SCRIPT], { cwd: repo, env: GIT_ENV, stdio: "ignore" });
    const exited = new Promise<number | null>((resolve) => run.on("exit", resolve));
    // Until the step has written its whole id: an empty file would read as 0, the id of no process
    const pid = await vi.waitFor(
      () => {
        const written = Number(readFileSync(path.join(repo, "slow.pid"), "utf8"));
        expect(written).toBeGreaterThan(0);
        return written;
      },
      { timeout: 5000 },
    );

    run.kill("SIGTERM");

    expect(await exited).toBe(130);
    await vi.waitFor(
      () => {
        expect(isRunning(pid)).toBe(false);
      },
      { timeout: 5000 },
    );
  });

  it("rejects a step that is not a script of package.json and runs nothing", () => {
    createProject([["good", "missing"]], { good: "touch ran" });

    const result = verify();

    expect({ status: result.status, stderr: result.stderr.trim(), ran: existsSync(path.join(repo, "ran")) }).toEqual({
      status: 1,
      stderr: '✗ verifyLanes step "missing" is not a script of package.json',
      ran: false,
    });
  });

  it("rejects verifyLanes that are not lists of script names", () => {
    createProject(["good"], { good: "echo 1" });

    const result = verify();

    expect({ status: result.status, stderr: result.stderr.trim() }).toEqual({
      status: 1,
      stderr: "✗ verifyLanes in package.json is not a list of lanes, each a non-empty list of script names",
    });
  });

  it("exits 2 with the usage on an unknown option", () => {
    createProject([["good"]], { good: "echo 1" });

    const result = verify("--loud");

    expect({ status: result.status, stderr: result.stderr.trim() }).toEqual({
      status: 2,
      stderr: "usage: verify.sh [--brief]",
    });
  });
});

describe("pnpm lint", { timeout: E2E_TEST_TIMEOUT_MS }, () => {
  // The ESLint part of the `lint` script, run with this repository's ESLint over a one-rule config
  const lintArgs = (): string[] => {
    const manifest = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    const [command = "", ...args] = (manifest.scripts.lint ?? "").split(" && ")[0]?.split(" ") ?? [];
    expect(command).toBe("eslint");
    return args;
  };
  const lint = (): SpawnSyncReturns<string> => spawnSync(ESLINT, lintArgs(), { cwd: repo, encoding: "utf8" });

  beforeEach(() => {
    writeFileSync(path.join(repo, "eslint.config.mjs"), 'export default [{ rules: { "no-var": "error" } }];\n');
    writeFileSync(path.join(repo, "index.js"), "export const a = 1;\n");
  });

  it("keeps its cache under node_modules/.cache/eslint/", () => {
    lint();

    expect(readdirSync(path.join(repo, "node_modules", ".cache", "eslint")).length).toBeGreaterThan(0);
  });

  it("fails on an error in a file changed after the cache was written", () => {
    lint();
    writeFileSync(path.join(repo, "index.js"), "export var a = 1;\n");

    const result = lint();

    expect({ status: result.status, file: result.stdout.includes("index.js") }).toEqual({ status: 1, file: true });
  });
});
