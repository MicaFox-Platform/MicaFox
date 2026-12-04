import pino from "pino";
import { describe, expect, it } from "vitest";

import { createTestEvents } from "../../../../test/events/test-events.js";
import { emptyFeature } from "../../../../test/feature/fixtures.js";
import type { HubEvent } from "../../events/index.js";
import { FeatureEventError } from "../contract.js";
import type { ProtocolAccess, ProtocolDefinition } from "../contract.js";
import { createProtocols } from "../protocols.js";
import { createFeatureRegistry } from "../registry.js";

const ORG = "0b6f3a52-6a3e-4e55-9d0c-6f1c1d2b8a01";

// Protocol modules that keep the access they were created with
const setup = (definitions: Array<{ feature: string; protocol: ProtocolDefinition }>) => {
  const { bus } = createTestEvents();
  const heard: HubEvent[] = [];
  bus.subscribe((event) => heard.push(event));
  const registry = createFeatureRegistry(
    definitions.map(({ feature, protocol }) => emptyFeature(feature, { protocol })),
    undefined,
  );
  const calls: Array<[string, string]> = [];
  const upserts: string[] = [];
  const protocols = createProtocols({
    registry,
    db: {
      forOrg: async (orgId) => {
        calls.push(["forOrg", orgId]);
        return await Promise.resolve(undefined as never);
      },
      writer: {
        insert: () => undefined,
        upsert: (table) => {
          upserts.push(table);
        },
      },
    },
    bus,
    sdk: {
      resend: async () => {
        await Promise.resolve();
      },
    },
    now: () => 42,
    timers: { setTimeout: (callback, ms) => setTimeout(callback, ms), clearTimeout },
    log: pino({ level: "silent" }),
    warnCollapsed: () => undefined,
    online: (environmentId) => [{ instanceId: environmentId, service: undefined, labels: {}, modules: ["debugger"] }],
  });
  return { protocols, bus, heard, calls, upserts };
};

const keeping = (
  module: string,
  kept: ProtocolAccess[],
  extra: { api?: unknown; stop?: () => Promise<void> } = {},
) => ({
  module,
  create: (access: ProtocolAccess) => {
    kept.push(access);
    return {
      state: async () => await Promise.resolve([]),
      onMessage: async () => {
        await Promise.resolve();
      },
      ...extra,
    };
  },
});

describe("the features' protocol modules", () => {
  it("creates each module once, and hands out the api of those that have one by feature", () => {
    const kept: ProtocolAccess[] = [];
    const { protocols } = setup([
      { feature: "debugger", protocol: keeping("debugger", kept, { api: { read: true } }) },
      { feature: "probes", protocol: keeping("probes", kept) },
    ]);

    expect(protocols.modules.map((module) => module.module)).toEqual(["debugger", "probes"]);
    expect(kept).toHaveLength(2);
    expect(protocols.apis).toEqual(new Map([["debugger", { read: true }]]));
  });

  it("publishes the feature's event in the organization it names, by the system", () => {
    const kept: ProtocolAccess[] = [];
    const { heard } = setup([{ feature: "debugger", protocol: keeping("debugger", kept) }]);

    kept[0]?.publish({
      type: "debugger.statuses.changed",
      orgId: ORG,
      environmentId: "env-1",
      data: { environmentId: "env-1" },
    });

    expect(heard).toEqual([
      {
        type: "debugger.statuses.changed",
        orgId: ORG,
        environmentId: "env-1",
        actor: { userId: "system" },
        data: { environmentId: "env-1" },
      },
    ]);
  });

  it("refuses an event that is not the feature's own", () => {
    const kept: ProtocolAccess[] = [];
    const { heard } = setup([{ feature: "debugger", protocol: keeping("debugger", kept) }]);

    expect(() => kept[0]?.publish({ type: "keys.revoked", orgId: ORG, data: {} })).toThrow(FeatureEventError);
    expect(heard).toEqual([]);
  });

  it("lets a module hear its feature's events only, until it unsubscribes", () => {
    const kept: ProtocolAccess[] = [];
    const { bus } = setup([{ feature: "debugger", protocol: keeping("debugger", kept) }]);
    const heard: string[] = [];
    const unsubscribe = kept[0]?.subscribe((event) => heard.push(event.type));
    const publish = (type: string): void => {
      bus.publish({ type, orgId: ORG, actor: { userId: "system" }, data: {} });
    };

    publish("debugger.breakpoint.changed");
    publish("instance.connected");
    unsubscribe?.();
    publish("debugger.breakpoint.changed");

    expect(heard).toEqual(["debugger.breakpoint.changed"]);
  });

  it("gives a module the database's scope and write queue, the clock and the online instances", async () => {
    const kept: ProtocolAccess[] = [];
    const { calls, upserts } = setup([{ feature: "debugger", protocol: keeping("debugger", kept) }]);
    const access = kept[0];

    await access?.forOrg(ORG, async () => {
      await Promise.resolve();
    });
    access?.writer.upsert("debugger_breakpoint_statuses", ORG, {}, ["breakpoint_id"]);

    expect(calls).toEqual([["forOrg", ORG]]);
    expect(upserts).toEqual(["debugger_breakpoint_statuses"]);
    expect(access?.now()).toBe(42);
    expect(access?.instances.online("env-1").map((instance) => instance.instanceId)).toEqual(["env-1"]);
  });

  it("stops every module in order, and goes on when one fails", async () => {
    const order: string[] = [];
    const kept: ProtocolAccess[] = [];
    const { protocols } = setup([
      {
        feature: "debugger",
        protocol: keeping("debugger", kept, {
          stop: async () => {
            order.push("debugger");
            await Promise.reject(new Error("could not flush"));
          },
        }),
      },
      {
        feature: "probes",
        protocol: keeping("probes", kept, {
          stop: async () => {
            order.push("probes");
            await Promise.resolve();
          },
        }),
      },
    ]);

    await protocols.stop();

    expect(order).toEqual(["debugger", "probes"]);
  });

  it("lets a module that cannot be created fail the build of the hub", () => {
    const failing: ProtocolDefinition = {
      module: "debugger",
      create: () => {
        throw new Error("no cache");
      },
    };

    expect(() => setup([{ feature: "debugger", protocol: failing }])).toThrow("no cache");
  });
});
