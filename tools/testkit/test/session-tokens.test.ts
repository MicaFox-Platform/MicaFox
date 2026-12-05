// .claude/scripts/session-tokens.sh, the token use of a Claude Code session and its subagents that /task runs are
// compared by. Each test writes transcripts into a throwaway Claude Code config folder and runs the script on them.

import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { cleanEnv } from "./script-env/index.js";

const ROOT = path.join(import.meta.dirname, "..", "..", "..");
const SCRIPT = path.join(ROOT, ".claude", "scripts", "session-tokens.sh");
const SESSION = "5e5510a1-0000-4000-8000-000000000001";

let config: string;

interface Usage {
  input: number;
  written: number;
  read: number;
  output: number;
}

// One stored record of an answer: Claude Code writes one per content block, each with the usage of the whole request.
// The usage keys are the API's snake_case
const answer = (requestId: string, usage: Usage): string =>
  JSON.stringify({
    type: "assistant",
    requestId,
    message: {
      role: "assistant",
      usage: Object.fromEntries([
        ["input_tokens", usage.input],
        ["cache_creation_input_tokens", usage.written],
        ["cache_read_input_tokens", usage.read],
        ["output_tokens", usage.output],
      ]),
    },
  });

const writeTranscript = (file: string, lines: string[]): void => {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${lines.join("\n")}\n`);
};

const sessionTokens = (argument: string): SpawnSyncReturns<string> =>
  spawnSync("bash", [SCRIPT, argument], {
    env: { ...cleanEnv(), ...Object.fromEntries([["CLAUDE_CONFIG_DIR", config]]) },
    encoding: "utf8",
  });

const transcriptPath = (): string => path.join(config, "projects", "-repo", `${SESSION}.jsonl`);

beforeEach(() => {
  config = mkdtempSync(path.join(tmpdir(), "micafox-session-tokens-"));
  writeTranscript(transcriptPath(), [
    JSON.stringify({ type: "user", message: { role: "user", content: "/task" } }),
    answer("req-1", { input: 3, written: 1000, read: 0, output: 50 }),
    answer("req-1", { input: 3, written: 1000, read: 0, output: 50 }),
    answer("req-2", { input: 1, written: 200, read: 1000, output: 70 }),
  ]);
});

afterEach(() => {
  rmSync(config, { recursive: true, force: true });
});

describe("session-tokens.sh", () => {
  it("counts each API request once, with the largest context the session sent", () => {
    const result = sessionTokens(SESSION);

    expect({ status: result.status, stdout: result.stdout.trim() }).toEqual({
      status: 0,
      stdout:
        "session: 2 calls, input 2204 (uncached 4, cache write 1200, cache read 1000), output 120, peak context 1201",
    });
  });

  it("adds the session's subagents, given the transcript's path", () => {
    writeTranscript(path.join(config, "projects", "-repo", SESSION, "subagents", "agent-a.jsonl"), [
      answer("req-3", { input: 2, written: 500, read: 0, output: 30 }),
    ]);

    const result = sessionTokens(transcriptPath());

    expect(result.stdout.trim().split("\n").slice(1)).toEqual([
      "subagents (1): 1 calls, input 502 (uncached 2, cache write 500, cache read 0), output 30",
      "total: 3 calls, input 2706 (uncached 6, cache write 1700, cache read 1000), output 150",
    ]);
  });

  it("fails and says where it looked when no transcript has the session's id", () => {
    const result = sessionTokens("unknown");

    expect({ status: result.status, stderr: result.stderr.trim() }).toEqual({
      status: 1,
      stderr: `✗ no transcript of session unknown in ${config}/projects/`,
    });
  });
});
