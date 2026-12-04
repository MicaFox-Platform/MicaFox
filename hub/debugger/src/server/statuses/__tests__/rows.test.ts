import { describe, expect, it } from "vitest";

import { statusRows } from "../rows.js";
import type { StatusRowsInput } from "../rows.js";

const saved = (generation: number, status = "active", message?: string) => ({
  status,
  message,
  generation,
  updatedAtMs: 5000,
});

const input = (overrides: Partial<StatusRowsInput>): StatusRowsInput => ({
  breakpoint: { generation: 2, placedGeneration: 2 },
  saved: new Map(),
  online: new Map(),
  sentAt: () => undefined,
  nowMs: 100_000,
  ...overrides,
});

describe("statusRows", () => {
  it("shows an instance that answered, with whether it is online and its message", () => {
    const rows = statusRows(
      input({
        saved: new Map([["a", saved(2, "error", "no code at line 42")]]),
        online: new Map([["a", true]]),
      }),
    );

    expect(rows).toEqual([
      {
        instanceId: "a",
        online: true,
        status: "error",
        message: "no code at line 42",
        current: true,
        updatedAt: "1970-01-01T00:00:05.000Z",
      },
    ]);
  });

  it("keeps the last status of an instance that went offline", () => {
    const rows = statusRows(input({ saved: new Map([["gone", saved(2)]]) }));

    expect(rows.map((row) => [row.instanceId, row.online, row.status])).toEqual([["gone", false, "active"]]);
  });

  it("shows a status the hub does not know as unknown", () => {
    const rows = statusRows(input({ saved: new Map([["a", saved(2, "paused")]]), online: new Map([["a", true]]) }));

    expect(rows[0]?.status).toBe("unknown");
  });

  it("shows no answer for an online targeted instance that has none 10 s after its list was sent", () => {
    const rows = statusRows(input({ online: new Map([["a", true]]), sentAt: () => 80_000 }));

    expect(rows.map((row) => [row.instanceId, row.status, row.updatedAt])).toEqual([
      ["a", "noAnswer", "1970-01-01T00:01:20.000Z"],
    ]);
  });

  it("shows nothing yet for an online targeted instance within its 10 s", () => {
    expect(statusRows(input({ online: new Map([["a", true]]), sentAt: () => 95_000 }))).toEqual([]);
  });

  it("shows no answer for no instance the breakpoint does not target", () => {
    expect(statusRows(input({ online: new Map([["a", false]]), sentAt: () => 1000 }))).toEqual([]);
  });

  it("marks a status from before the breakpoint was placed anew as not current", () => {
    const rows = statusRows(
      input({ breakpoint: { generation: 3, placedGeneration: 3 }, saved: new Map([["a", saved(2)]]) }),
    );

    expect(rows[0]?.current).toBe(false);
  });

  it("lists the instances in order", () => {
    const rows = statusRows(
      input({
        saved: new Map([
          ["b", saved(2)],
          ["a", saved(2)],
        ]),
      }),
    );

    expect(rows.map((row) => row.instanceId)).toEqual(["a", "b"]);
  });
});
