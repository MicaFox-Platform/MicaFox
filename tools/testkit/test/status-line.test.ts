// .claude/scripts/status-line.sh, the project's Claude Code status line: the step the agent last reported in the
// session, the context its last request used and the 5-hour plan usage, from the JSON Claude Code passes on stdin and
// the end of the session's transcript. Each test runs the script on a fixture transcript in a throwaway folder.

import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { cleanEnv } from "./script-env/index.js";

const ROOT = path.join(import.meta.dirname, "..", "..", "..");
const SCRIPT = path.join(ROOT, ".claude", "scripts", "status-line.sh");

let dir: string;

// One stored message of the transcript: Claude Code writes one record per content block
const message = (type: "assistant" | "user", text: string): string =>
  JSON.stringify({ type, message: { role: type, content: [{ type: "text", text }] } });

// A tool call of the agent whose input quotes a step, as an edit of a test or a doc does
const toolCall = (quoted: string): string =>
  JSON.stringify({
    type: "assistant",
    message: {
      role: "assistant",
      content: [{ type: "tool_use", name: "Edit", input: Object.fromEntries([["new_string", quoted]]) }],
    },
  });

// What Claude Code sends on stdin, with the keys of its own JSON
const session = (transcript: string | undefined, fiveHour?: number): string =>
  JSON.stringify({
    ...(transcript === undefined ? {} : Object.fromEntries([["transcript_path", transcript]])),
    ...Object.fromEntries([
      [
        "context_window",
        Object.fromEntries([
          ["total_input_tokens", 312_456],
          ["context_window_size", 1_000_000],
        ]),
      ],
    ]),
    ...(fiveHour === undefined
      ? {}
      : Object.fromEntries([
          ["rate_limits", Object.fromEntries([["five_hour", Object.fromEntries([["used_percentage", fiveHour]])]])],
        ])),
  });

const writeTranscript = (lines: string[]): string => {
  const file = path.join(dir, "session.jsonl");
  writeFileSync(file, `${lines.join("\n")}\n`);
  return file;
};

const statusLine = (input: string): SpawnSyncReturns<string> =>
  spawnSync("bash", [SCRIPT], { input, env: cleanEnv(), encoding: "utf8" });

beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), "micafox-status-line-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("status-line.sh", () => {
  it("shows the last step the agent reported, the context of its last request and the 5-hour usage", () => {
    const transcript = writeTranscript([
      message("assistant", "[3/19] reading the card"),
      message("assistant", "[4/19] writing tests\nThe first test covers the parser."),
      message("assistant", "No step in this one."),
    ]);

    const result = statusLine(session(transcript, 42.6));

    expect({ status: result.status, stdout: result.stdout }).toEqual({
      status: 0,
      stdout: "[4/19] writing tests · ctx 312k/1M 31% · 5h 43%\n",
    });
  });

  it("never takes a step from the agent's tool calls, however many come after its message", () => {
    const transcript = writeTranscript([
      message("assistant", "[4/9] writing the tests"),
      ...Array.from({ length: 6 }, () => toolCall("[9/9] quoted in a test")),
    ]);

    const result = statusLine(session(transcript));

    expect(result.stdout).toBe("[4/9] writing the tests · ctx 312k/1M 31%\n");
  });

  it("never takes a step from a message the agent did not write", () => {
    const transcript = writeTranscript([
      message("assistant", "[2/8] planning"),
      message("user", "[9/9] quoted by the user"),
    ]);

    const result = statusLine(session(transcript));

    expect(result.stdout).toBe("[2/8] planning · ctx 312k/1M 31%\n");
  });

  it("shows the context alone when the session reported no step", () => {
    const transcript = writeTranscript([message("assistant", "A reply without a step.")]);

    const result = statusLine(session(transcript));

    expect(result.stdout).toBe("ctx 312k/1M 31%\n");
  });

  it("shows the context alone when the transcript is missing", () => {
    const result = statusLine(session(path.join(dir, "missing.jsonl")));

    expect({ status: result.status, stdout: result.stdout }).toEqual({ status: 0, stdout: "ctx 312k/1M 31%\n" });
  });

  it("skips a line it cannot parse, as the end of a transcript starts with a cut one", () => {
    const transcript = writeTranscript([
      '{"type":"assistant","message":{"content":[{"type":"text","text":"[9/9] cut',
      message("assistant", "[5/8] checking"),
    ]);

    const result = statusLine(session(transcript));

    expect({ status: result.status, stdout: result.stdout, stderr: result.stderr }).toEqual({
      status: 0,
      stdout: "[5/8] checking · ctx 312k/1M 31%\n",
      stderr: "",
    });
  });

  it("cuts a long step to 60 characters", () => {
    const transcript = writeTranscript([message("assistant", `[1/2] ${"a".repeat(80)}`)]);

    const result = statusLine(session(transcript));

    expect(result.stdout).toBe(`[1/2] ${"a".repeat(53)}… · ctx 312k/1M 31%\n`);
  });

  it("prints nothing and exits 0 on input that is not JSON", () => {
    const result = statusLine("not json");

    expect({ status: result.status, stdout: result.stdout, stderr: result.stderr }).toEqual({
      status: 0,
      stdout: "",
      stderr: "",
    });
  });
});
