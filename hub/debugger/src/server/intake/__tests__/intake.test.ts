import { describe, expect, it, vi } from "vitest";

import { NOW, rowOf } from "../../../../test/breakpoints/breakpoint-row.js";
import type { BreakpointCache } from "../../cache/index.js";
import { createStatusStore } from "../../statuses/index.js";
import type { StatusFlush } from "../../statuses/index.js";
import { createIntake } from "../index.js";

const ROW = rowOf({ generation: 2, placedGeneration: 1 });
const SESSION = {
  orgId: ROW.orgId,
  projectId: ROW.projectId,
  environmentId: ROW.environmentId,
  instanceId: "checkout-7d9f",
  service: "checkout",
  labels: {},
};
const statusOf = (breakpointId: string, status = "active"): Record<string, unknown> => ({
  version: 1,
  module: "debugger",
  type: "breakpointStatus",
  breakpointId,
  status,
});
const WIRE = `${ROW.id}.2`;

const setup = (rows = [ROW], bump: () => Promise<unknown> = async () => await Promise.resolve({ generation: 3 })) => {
  const store = createStatusStore();
  const changed = vi.fn();
  const flush: StatusFlush = { changed, stop: vi.fn() };
  const removedListeners: Array<(environmentId: string, breakpointId: string) => void> = [];
  const cache: BreakpointCache = {
    ready: async () => {
      await Promise.resolve();
    },
    breakpointsOf: () => rows,
    find: (environmentId, breakpointId) =>
      rows.find((row) => row.environmentId === environmentId && row.id === breakpointId),
    onRemoved: (listener) => {
      removedListeners.push(listener);
    },
    stop: vi.fn(),
  };
  const access = {
    forOrg: vi.fn(bump) as never,
    publish: vi.fn(),
    sdk: {
      resend: vi.fn(async () => {
        await Promise.resolve();
      }),
    },
    now: () => NOW,
    warnCollapsed: vi.fn(),
  };
  const intake = createIntake({ access, cache, store, flush });
  return { intake, store, changed, access, removedListeners };
};

describe("taking in a status", () => {
  it("keeps the latest status of the breakpoint on the instance and asks for it to be written", () => {
    const { intake, store, changed } = setup();

    intake.onStatus(SESSION, statusOf(WIRE, "error"));

    expect(store.get(ROW.environmentId, ROW.id, "checkout-7d9f")).toMatchObject({
      status: "error",
      generation: 2,
      updatedAtMs: NOW,
      orgId: ROW.orgId,
    });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("drops a status of a malformed id and counts it", () => {
    const { intake, store } = setup();

    intake.onStatus(SESSION, statusOf("bp-1.1"));

    expect(intake.drops()).toMatchObject({ "malformed-id": 1 });
    expect(store.takeChanged()).toEqual([]);
  });

  it("drops a status that does not pass its schema and counts it", () => {
    const { intake } = setup();

    intake.onStatus(SESSION, { type: "breakpointStatus" });

    expect(intake.drops()).toMatchObject({ invalid: 1 });
  });

  it("drops a status of an unknown breakpoint and counts it", () => {
    const { intake } = setup();

    intake.onStatus(SESSION, statusOf("00000000-0000-4000-8000-000000000009.1"));

    expect(intake.drops()).toMatchObject({ "unknown-breakpoint": 1 });
  });

  it("drops a status of a breakpoint of another environment as unknown", () => {
    const { intake, store } = setup();

    intake.onStatus({ ...SESSION, environmentId: "d3a5b7c9-2c4e-4a68-8b9d-1f3e5a7c9d20" }, statusOf(WIRE));

    expect(intake.drops()).toMatchObject({ "unknown-breakpoint": 1 });
    expect(store.takeChanged()).toEqual([]);
  });

  it("drops a status of a breakpoint that does not aim at the instance as unknown", () => {
    const { intake, store } = setup([rowOf({ id: ROW.id, generation: 2, service: "cart" })]);

    intake.onStatus(SESSION, statusOf(WIRE));

    expect(intake.drops()).toMatchObject({ "unknown-breakpoint": 1 });
    expect(store.takeChanged()).toEqual([]);
  });

  it("drops a status of a generation the breakpoint has not reached", () => {
    const { intake } = setup();

    intake.onStatus(SESSION, statusOf(`${ROW.id}.3`));

    expect(intake.drops()).toMatchObject({ "unknown-generation": 1 });
  });

  it("ignores a status of an older generation than the stored one, without counting it as a drop", () => {
    const { intake, store, changed } = setup();
    intake.onStatus(SESSION, statusOf(WIRE, "active"));
    changed.mockClear();

    intake.onStatus(SESSION, statusOf(`${ROW.id}.1`, "error"));

    expect(store.get(ROW.environmentId, ROW.id, "checkout-7d9f")?.status).toBe("active");
    expect(changed).not.toHaveBeenCalled();
    expect(Object.values(intake.drops())).toEqual([0, 0, 0, 0]);
  });

  it("forgets the statuses of a breakpoint the cache lost", () => {
    const { intake, store, removedListeners } = setup();
    intake.onStatus(SESSION, statusOf(WIRE));

    removedListeners.forEach((listener) => {
      listener(ROW.environmentId, ROW.id);
    });

    expect(store.get(ROW.environmentId, ROW.id, "checkout-7d9f")).toBeUndefined();
  });
});

describe("an expired status", () => {
  it("bumps the generation, tells the screens and resends, when time is left", async () => {
    const { intake, access } = setup();

    intake.onStatus(SESSION, statusOf(WIRE, "expired"));
    await intake.idle();

    expect(access.publish).toHaveBeenCalledWith({
      type: "debugger.breakpoint.changed",
      orgId: ROW.orgId,
      environmentId: ROW.environmentId,
      data: { breakpointId: ROW.id, environmentId: ROW.environmentId },
    });
    expect(access.sdk.resend).toHaveBeenCalledWith(ROW.environmentId, "debugger");
  });

  it("bumps a breakpoint once for the statuses of many instances", async () => {
    const { intake, access } = setup();

    intake.onStatus(SESSION, statusOf(WIRE, "expired"));
    intake.onStatus({ ...SESSION, instanceId: "checkout-a1b2" }, statusOf(WIRE, "expired"));
    await intake.idle();

    expect(access.forOrg).toHaveBeenCalledTimes(1);
  });

  it("leaves the generation when the breakpoint is within 5 s of its end", async () => {
    const { intake, access } = setup([rowOf({ id: ROW.id, generation: 2, expiresAt: new Date(NOW + 5000) })]);

    intake.onStatus(SESSION, statusOf(WIRE, "expired"));
    await intake.idle();

    expect(access.forOrg).not.toHaveBeenCalled();
  });

  it("tells nobody when a change made at the same time already moved the generation", async () => {
    const { intake, access } = setup([ROW], async () => {
      await Promise.resolve(undefined);
    });

    intake.onStatus(SESSION, statusOf(WIRE, "expired"));
    await intake.idle();

    expect([access.publish.mock.calls, access.sdk.resend.mock.calls]).toEqual([[], []]);
  });

  it("warns, and throws nothing, when the bump cannot be written", async () => {
    const { intake, access } = setup([ROW], async () => await Promise.reject(new Error("database down")));

    intake.onStatus(SESSION, statusOf(WIRE, "expired"));
    await intake.idle();

    expect(access.warnCollapsed).toHaveBeenCalledWith(
      "debugger.bump-failed",
      expect.objectContaining({ environmentId: ROW.environmentId }),
      "debugger.bump-failed",
    );
    expect(access.publish).not.toHaveBeenCalled();
  });
});
