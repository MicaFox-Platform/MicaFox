import { describe, expect, it } from "vitest";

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

/** What the intake sent to the hub and to the flush, in order. */
interface Recorded {
  /** The organization of each transaction a bump opened. */
  bumps: string[];
  published: unknown[];
  resent: Array<[environmentId: string, module: string]>;
  warnings: Array<{ key: string; fields: Record<string, unknown>; message: string }>;
  /** How many times the intake told the flush that a status was recorded. */
  changes: number;
}

const setup = (rows = [ROW], bump: () => Promise<unknown> = async () => await Promise.resolve({ generation: 3 })) => {
  const store = createStatusStore();
  const recorded: Recorded = { bumps: [], published: [], resent: [], warnings: [], changes: 0 };
  const flush: StatusFlush = {
    changed: () => {
      recorded.changes += 1;
    },
    stop: () => undefined,
  };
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
    stop: () => undefined,
  };
  const access = {
    // Never runs the transaction: it answers with what `bump` gives, as the generation's update would
    forOrg: (async (orgId: string) => {
      recorded.bumps.push(orgId);
      return await bump();
    }) as never,
    publish: (event: unknown) => {
      recorded.published.push(event);
    },
    sdk: {
      resend: async (environmentId: string, module: string) => {
        recorded.resent.push([environmentId, module]);
        await Promise.resolve();
      },
    },
    now: () => NOW,
    warnCollapsed: (key: string, fields: Record<string, unknown>, message: string) => {
      recorded.warnings.push({ key, fields, message });
    },
  };
  const intake = createIntake({ access, cache, store, flush });
  return { intake, store, recorded, removedListeners };
};

describe("taking in a status", () => {
  it("keeps the latest status of the breakpoint on the instance and asks for it to be written", () => {
    const { intake, store, recorded } = setup();

    intake.onStatus(SESSION, statusOf(WIRE, "error"));

    expect(store.get(ROW.environmentId, ROW.id, "checkout-7d9f")).toMatchObject({
      status: "error",
      generation: 2,
      updatedAtMs: NOW,
      orgId: ROW.orgId,
    });
    expect(recorded.changes).toBe(1);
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
    const { intake, store, recorded } = setup();
    intake.onStatus(SESSION, statusOf(WIRE, "active"));

    intake.onStatus(SESSION, statusOf(`${ROW.id}.1`, "error"));

    expect(store.get(ROW.environmentId, ROW.id, "checkout-7d9f")?.status).toBe("active");
    // The change of the first status only
    expect(recorded.changes).toBe(1);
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
    const { intake, recorded } = setup();

    intake.onStatus(SESSION, statusOf(WIRE, "expired"));
    await intake.idle();

    expect({ published: recorded.published, resent: recorded.resent }).toEqual({
      published: [
        {
          type: "debugger.breakpoint.changed",
          orgId: ROW.orgId,
          environmentId: ROW.environmentId,
          data: { breakpointId: ROW.id, environmentId: ROW.environmentId },
        },
      ],
      resent: [[ROW.environmentId, "debugger"]],
    });
  });

  it("bumps a breakpoint once for the statuses of many instances", async () => {
    const { intake, recorded } = setup();

    intake.onStatus(SESSION, statusOf(WIRE, "expired"));
    intake.onStatus({ ...SESSION, instanceId: "checkout-a1b2" }, statusOf(WIRE, "expired"));
    await intake.idle();

    expect(recorded.bumps).toEqual([ROW.orgId]);
  });

  it("leaves the generation when the breakpoint is within 5 s of its end", async () => {
    const { intake, recorded } = setup([rowOf({ id: ROW.id, generation: 2, expiresAt: new Date(NOW + 5000) })]);

    intake.onStatus(SESSION, statusOf(WIRE, "expired"));
    await intake.idle();

    expect(recorded.bumps).toEqual([]);
  });

  it("tells nobody when a change made at the same time already moved the generation", async () => {
    const { intake, recorded } = setup([ROW], async () => {
      await Promise.resolve(undefined);
    });

    intake.onStatus(SESSION, statusOf(WIRE, "expired"));
    await intake.idle();

    expect({ published: recorded.published, resent: recorded.resent }).toEqual({ published: [], resent: [] });
  });

  it("warns, and throws nothing, when the bump cannot be written", async () => {
    const { intake, recorded } = setup([ROW], async () => await Promise.reject(new Error("database down")));

    intake.onStatus(SESSION, statusOf(WIRE, "expired"));
    await intake.idle();

    expect({ warnings: recorded.warnings, published: recorded.published }).toMatchObject({
      warnings: [
        {
          key: "debugger.bump-failed",
          fields: { environmentId: ROW.environmentId },
          message: "debugger.bump-failed",
        },
      ],
      published: [],
    });
  });
});
