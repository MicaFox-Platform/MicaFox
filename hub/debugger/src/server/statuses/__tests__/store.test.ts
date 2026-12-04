import { describe, expect, it } from "vitest";

import { statusOf } from "../../../../test/statuses/stored-status.js";
import { createStatusStore } from "../store.js";

describe("the status store", () => {
  it("keeps the latest status of a breakpoint on an instance", () => {
    const store = createStatusStore();

    store.record(statusOf({ status: "pending" }));
    store.record(statusOf({ status: "active", updatedAtMs: 2000 }));

    expect(store.get("env-1", "bp-1", "a")?.status).toBe("active");
  });

  it("ignores a status for an older generation than the stored one", () => {
    const store = createStatusStore();
    store.record(statusOf({ generation: 2, status: "active" }));

    const isKept = store.record(statusOf({ generation: 1, status: "error" }));

    expect(isKept).toBe(false);
    expect(store.get("env-1", "bp-1", "a")?.status).toBe("active");
  });

  it("takes a status for the same generation as the stored one", () => {
    const store = createStatusStore();
    store.record(statusOf({ generation: 2, status: "pending" }));

    expect(store.record(statusOf({ generation: 2, status: "active" }))).toBe(true);
  });

  it("hands over each changed pair once, with its latest status", () => {
    const store = createStatusStore();
    store.record(statusOf({ status: "pending" }));
    store.record(statusOf({ status: "active" }));
    store.record(statusOf({ instanceId: "b" }));

    const first = store.takeChanged();
    const second = store.takeChanged();

    expect(first.map((status) => [status.instanceId, status.status])).toEqual([
      ["a", "active"],
      ["b", "active"],
    ]);
    expect(second).toEqual([]);
  });

  it("lists the stored statuses of a breakpoint by instance", () => {
    const store = createStatusStore();
    store.record(statusOf({ instanceId: "a" }));
    store.record(statusOf({ instanceId: "b", status: "error" }));
    store.record(statusOf({ breakpointId: "bp-2", instanceId: "c" }));

    expect([...store.ofBreakpoint("env-1", "bp-1").keys()]).toEqual(["a", "b"]);
  });

  it("keeps the time an instance was last sent its list", () => {
    const store = createStatusStore();

    store.markSent("env-1", "a", 500);
    store.markSent("env-1", "a", 900);

    expect(store.sentAt("env-1", "a")).toBe(900);
    expect(store.sentAt("env-1", "b")).toBeUndefined();
  });

  it("forgets a deleted breakpoint's statuses, written or not", () => {
    const store = createStatusStore();
    store.record(statusOf());

    store.removeBreakpoint("env-1", "bp-1");

    expect(store.get("env-1", "bp-1", "a")).toBeUndefined();
    expect(store.takeChanged()).toEqual([]);
  });

  it("forgets written statuses and list times of offline instances, and keeps the others and the unwritten", () => {
    const store = createStatusStore();
    store.record(statusOf({ instanceId: "online" }));
    store.record(statusOf({ instanceId: "offline-written" }));
    store.takeChanged();
    store.record(statusOf({ instanceId: "offline-unwritten" }));
    store.markSent("env-1", "online", 1);
    store.markSent("env-1", "offline-written", 1);

    store.forgetOffline("env-1", new Set(["online"]));

    expect([...store.ofBreakpoint("env-1", "bp-1").keys()]).toEqual(["online", "offline-unwritten"]);
    expect(store.sentAt("env-1", "offline-written")).toBeUndefined();
    expect(store.sentAt("env-1", "online")).toBe(1);
  });
});
