import type { Logger } from "pino";

import { FeatureEventError } from "./contract.js";
import type { OnlineInstanceView, ProtocolAccess, ProtocolModule, SdkApi } from "./contract.js";
import type { FeatureRegistry } from "./registry.js";
import type { Database, Writer } from "../db/index.js";
import { SYSTEM_ACTOR } from "../events/index.js";
import type { EventBus } from "../events/index.js";
import type { Timers } from "../observability/index.js";

/** What the protocol modules of the features need from the hub. */
export interface ProtocolsOptions {
  registry: FeatureRegistry;
  db: Pick<Database, "forOrg"> & { writer: Pick<Writer, "insert" | "upsert"> };
  bus: EventBus;
  sdk: SdkApi;
  now: () => number;
  timers: Timers;
  log: Logger;
  warnCollapsed: ProtocolAccess["warnCollapsed"];
  /** The instances of an environment this replica holds a session for. */
  online: (environmentId: string) => readonly OnlineInstanceView[];
}

/** The features' running protocol modules. */
export interface Protocols {
  modules: readonly ProtocolModule[];
  /** The `api` of each feature's module, by feature name; a feature without one is left out. */
  apis: ReadonlyMap<string, unknown>;
  /** Stops every module, one after another; a module that fails is logged and the rest still stop. */
  stop: () => Promise<void>;
}

// A module publishes and hears only its own feature's events, as a feature's routes do
const createAccess = (options: ProtocolsOptions, feature: string): ProtocolAccess => {
  const prefix = `${feature}.`;
  return {
    forOrg: async (orgId, run) => await options.db.forOrg(orgId, run),
    writer: options.db.writer,
    publish: (event) => {
      if (!event.type.startsWith(prefix)) {
        throw new FeatureEventError(feature, event.type);
      }
      options.bus.publish({
        type: event.type,
        orgId: event.orgId,
        ...(event.environmentId === undefined ? {} : { environmentId: event.environmentId }),
        actor: SYSTEM_ACTOR,
        data: event.data,
      });
    },
    subscribe: (listener) =>
      options.bus.subscribe((event) => {
        if (event.type.startsWith(prefix)) {
          listener(event);
        }
      }),
    now: options.now,
    timers: options.timers,
    log: options.log.child({ module: feature }),
    warnCollapsed: options.warnCollapsed,
    sdk: options.sdk,
    instances: { online: options.online },
  };
};

/** Creates the protocol module of every feature that serves one, once, when the hub is built. */
export const createProtocols = (options: ProtocolsOptions): Protocols => {
  const modules: ProtocolModule[] = [];
  const apis = new Map<string, unknown>();
  for (const { feature, part } of options.registry.modules) {
    const created = part.create(createAccess(options, feature));
    modules.push({ module: part.module, ...created });
    if (created.api !== undefined) {
      apis.set(feature, created.api);
    }
  }
  return {
    modules,
    apis,
    stop: async () => {
      for (const module of modules) {
        try {
          await module.stop?.();
        } catch (error) {
          options.log.error({ err: error, module: module.module }, "protocol.stop-failed");
        }
      }
    },
  };
};
