import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WebSocket } from "ws";

import type { Logger } from "../../../logger/index.js";
import { HubConnector } from "../hub-connector.js";

// ws is the transport boundary: it throws only for options the connector's own URL check rules out, so a test can
// make it throw only by replacing it
vi.mock(import("ws"), async (importOriginal) => {
  const ws = await importOriginal();
  return { ...ws, ...Object.fromEntries([["WebSocket", vi.fn(ws.WebSocket)]]) };
});

// A function expression, not an arrow: the connector calls ws with `new`, which an arrow cannot take
const failingWith = (code: string): (() => never) =>
  function (): never {
    throw Object.assign(new Error("ws rejected the options"), { code });
  };

describe("HubConnector when ws cannot open a socket", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    // The longest wait of the jitter range, so a wait equals the current delay
    vi.spyOn(Math, "random").mockReturnValue(1);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("logs a failure with another code in full, not as a repeat of the first", async () => {
    const lines: string[] = [];
    const record = (message: string): void => {
      lines.push(message);
    };
    const logger: Logger = { debug: record, info: record, warn: record, error: record };
    vi.mocked(WebSocket)
      .mockImplementationOnce(failingWith("ERR_TEST_A"))
      .mockImplementationOnce(failingWith("ERR_TEST_B"));
    const connector = new HubConnector({
      url: "wss://hub.example.com",
      logger,
      logLevel: "error",
      reconnect: { minDelayMs: 1000, maxDelayMs: 8000 },
    });

    connector.connect();
    await vi.advanceTimersByTimeAsync(1000);
    await connector.close();

    expect(lines).toEqual([
      "[micafox] connector: could not open a WebSocket to the hub (ERR_TEST_A)",
      "[micafox] connector: could not open a WebSocket to the hub (ERR_TEST_B)",
    ]);
  });
});
