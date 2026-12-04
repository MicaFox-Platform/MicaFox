import type { ProtocolEvent } from "@micafox/hub-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { statusOf } from "../../../../test/statuses/stored-status.js";
import { createStatusFlush } from "../flush.js";
import { createStatusStore } from "../store.js";

// The columns of the written row, which are `snake_case` in the table
const COLUMNS: Array<[string, unknown]> = [
  ["breakpoint_id", "bp-1"],
  ["instance_id", "a"],
  ["status", "active"],
  ["message", null],
  ["generation", 1],
  ["updated_at", "1970-01-01T00:00:02.000Z"],
];

const setup = (options: { isUpsertBroken?: boolean } = {}) => {
  const store = createStatusStore();
  const errors = vi.fn();
  const upserts: Array<{ table: string; orgId: string; row: Record<string, unknown>; key: readonly string[] }> = [];
  const published: ProtocolEvent[] = [];
  const flush = createStatusFlush({
    store,
    log: { error: errors },
    intervalMs: 1000,
    access: {
      writer: {
        insert: () => undefined,
        upsert: (table, orgId, ...target) => {
          if (options.isUpsertBroken === true && orgId === "org-1") {
            throw new RangeError("writer.upsert() takes a key of columns that the row sets");
          }
          upserts.push({ table, orgId, row: target[0], key: target[1] });
        },
      },
      publish: (event) => {
        published.push(event);
      },
      timers: {
        setTimeout: (callback, ms) => setTimeout(callback, ms),
        clearTimeout: (handle) => {
          clearTimeout(handle);
        },
      },
    },
  });
  return { store, flush, upserts, published, errors };
};

describe("writing the statuses", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("writes the latest status of each breakpoint and instance once a second, however many arrive", () => {
    const { store, flush, upserts } = setup();

    store.record(statusOf({ status: "pending" }));
    flush.changed();
    vi.advanceTimersByTime(400);
    store.record(statusOf({ status: "active", updatedAtMs: 2000 }));
    flush.changed();
    vi.advanceTimersByTime(599);
    const before = upserts.length;
    vi.advanceTimersByTime(1);

    expect(before).toBe(0);
    expect(upserts).toEqual([
      {
        table: "debugger_breakpoint_statuses",
        orgId: "org-1",
        key: ["breakpoint_id", "instance_id"],
        row: Object.fromEntries(COLUMNS),
      },
    ]);
  });

  it("publishes statuses.changed once per environment for each write, in its organization", () => {
    const { store, flush, published } = setup();
    store.record(statusOf({ instanceId: "a" }));
    store.record(statusOf({ instanceId: "b" }));
    store.record(statusOf({ environmentId: "env-2", orgId: "org-2", breakpointId: "bp-2" }));
    flush.changed();

    vi.advanceTimersByTime(1000);

    expect(published).toEqual([
      { type: "debugger.statuses.changed", orgId: "org-1", environmentId: "env-1", data: { environmentId: "env-1" } },
      { type: "debugger.statuses.changed", orgId: "org-2", environmentId: "env-2", data: { environmentId: "env-2" } },
    ]);
  });

  it("starts a new second with the next status", () => {
    const { store, flush, upserts } = setup();
    store.record(statusOf());
    flush.changed();
    vi.advanceTimersByTime(1000);

    store.record(statusOf({ updatedAtMs: 3000 }));
    flush.changed();
    vi.advanceTimersByTime(1000);

    expect(upserts).toHaveLength(2);
  });

  it("writes nothing and publishes nothing when no status changed", () => {
    const { flush, upserts, published } = setup();

    flush.stop();

    expect([upserts, published]).toEqual([[], []]);
  });

  it("writes what is recorded at once on stop, and no more afterwards", () => {
    const { store, flush, upserts } = setup();
    store.record(statusOf());
    flush.changed();

    flush.stop();
    vi.advanceTimersByTime(5000);

    expect(upserts).toHaveLength(1);
  });

  it("logs a row the queue refuses, writes the others, and announces only what was queued", () => {
    const { store, flush, upserts, published, errors } = setup({ isUpsertBroken: true });
    store.record(statusOf());
    store.record(statusOf({ environmentId: "env-2", orgId: "org-2", breakpointId: "bp-2" }));

    flush.stop();

    expect(errors).toHaveBeenCalledTimes(1);
    expect(upserts.map((upsert) => upsert.orgId)).toEqual(["org-2"]);
    expect(published.map((event) => event.environmentId)).toEqual(["env-2"]);
  });
});
