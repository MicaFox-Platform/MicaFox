import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { tmpdir } from "node:os";
import { afterEach, describe, expect, it } from "vitest";

import { BIN, envOf, TEST_MODE_LINES } from "./built-hub.js";

const children: ChildProcess[] = [];

afterEach(async () => {
  await Promise.all(
    children.splice(0).map(async (child) => {
      // One that died before it was ready has nothing to wait for, and its output explains the failure
      if (child.exitCode !== null || child.signalCode !== null) {
        return;
      }
      child.kill("SIGTERM");
      await new Promise((resolve) => child.once("exit", resolve));
    }),
  );
});

interface Started {
  line: Record<string, unknown>;
  stdout: () => string;
}

// The complete lines of the output that are JSON; a line a chunk cut in half waits for the rest
const jsonLinesOf = (stdout: string): Array<Record<string, unknown>> =>
  stdout
    .slice(0, stdout.lastIndexOf("\n") + 1)
    .split("\n")
    .filter((text) => text.startsWith("{"))
    .map((text) => JSON.parse(text) as Record<string, unknown>);

// Starts `micafox-hub start` as an operator does, and waits for its `hub.started` line
const startBuiltHub = async (): Promise<Started> => {
  const child = spawn(process.execPath, [BIN, "start"], {
    cwd: tmpdir(),
    env: envOf([`PATH=${process.env.PATH ?? ""}`, ...TEST_MODE_LINES]),
  });
  children.push(child);
  let stdout = "";
  const line = await new Promise<Record<string, unknown>>((resolve, reject) => {
    child.once("exit", (code) => {
      reject(new Error(`The hub exited with ${String(code)} before it was ready:\n${stdout}`));
    });
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
      const started = jsonLinesOf(stdout).find((entry) => entry.msg === "hub.started");
      if (started !== undefined) {
        resolve(started);
      }
    });
  });
  return { line, stdout: () => stdout };
};

describe("the built micafox-hub start in test mode", () => {
  it("logs everything a test needs in hub.started", async () => {
    const { line } = await startBuiltHub();

    expect(line).toMatchObject({
      url: expect.stringMatching(/^http:\/\/localhost:[1-9]\d*$/) as unknown,
      sdkUrl: expect.stringMatching(/^ws:\/\/localhost:[1-9]\d*\/sdk$/) as unknown,
      orgId: expect.any(String) as unknown,
      projectId: expect.any(String) as unknown,
      environmentId: expect.any(String) as unknown,
      testPassword: expect.any(String) as unknown,
      testProjectKey: expect.stringMatching(/^mfx_pk_[\w-]{43}$/) as unknown,
    });
  });

  it("lets the seeded owner log in with the generated password", async () => {
    const { line } = await startBuiltHub();
    const url = String(line.url);

    const response = await fetch(`${url}/api/v1/session`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: url },
      body: JSON.stringify({ email: "owner@micafox.test", password: line.testPassword }),
    });

    expect(response.status).toBe(200);
  });

  it("warns that it accepts SDK connections without a key", async () => {
    const { stdout } = await startBuiltHub();

    expect(stdout()).toContain("without a project key");
  });
});
