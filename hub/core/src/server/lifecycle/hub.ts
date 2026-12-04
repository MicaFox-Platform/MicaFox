import type { Logger } from "pino";

import { registerHealth } from "./health.js";
import type { Phase } from "./health.js";
import { runReadinessSteps } from "./readiness.js";
import type { ReadinessStep } from "./readiness.js";
import { createStop } from "./shutdown.js";
import type { Clock, StopHook, StopResult } from "./shutdown.js";
import type { FeatureParts } from "./startup.js";
import {
  addEvents,
  addJobs,
  addProtocols,
  addSdk,
  createFeatureParts,
  createPublicUrl,
  createStart,
  HubStateError,
  openDatabase,
  ownerSteps,
  testModeFields,
} from "./startup.js";
import { addAccess, createKeyUses } from "../access/index.js";
import type { AccessOptions, ActorResolver, TestSeed } from "../access/index.js";
import { createApp } from "../app/index.js";
import type { AppOptions, HubApp } from "../app/index.js";
import type { Settings } from "../config/index.js";
import { loadSettings, readSecretFile, summarizeSettings } from "../config/index.js";
import type { Database } from "../db/index.js";
import type { Events } from "../events/index.js";
import { addFeatureRoutes } from "../feature/index.js";
import type { Extension, Feature, FeatureRegistry, Gate, Protocols, SdkApi } from "../feature/index.js";
import type { Jobs } from "../jobs/index.js";
import { createLogger } from "../observability/index.js";
import type { HubLogger } from "../observability/index.js";
import { createInstances, createSdkResend } from "../sdk-endpoint/index.js";
import type { Instances } from "../sdk-endpoint/index.js";

/** What the app that runs the hub gives it; the settings come from `env`. */
export interface HubOptions {
  env: Readonly<Record<string, string | undefined>>;
  version: string;
  build: "hub" | "basic-hub";
  /** The core features in the order of their migrations; the extension's come after them. */
  features: readonly Feature[];
  /** The paid features of `ee/`, gated by entitlements; none in the basic hub. */
  extension?: Extension;
  /** The migrated `.tar.gz`, or `.tar`, a `pglite:memory` or a new `pglite:<folder>` starts from. */
  pgliteSeed?: string;
  logStream: NodeJS.WritableStream;
  /** Finds who makes a request; without it the actor comes from the session cookie. Tests give their own. */
  actorResolver?: ActorResolver;
  /** Reads a `*_FILE` setting's file; the default refuses a file over 64 KiB. */
  readFile?: (path: string) => string;
  clock?: Clock;
}

/** A hub that is listening; `ready` settles when its readiness steps are done. */
export interface RunningHub {
  url: string;
  ready: Promise<void>;
}

/** The hub as parts of the server use it: they add what must finish before ready and what must run on stop. */
export interface Hub {
  log: Logger;
  /** The database, through its three scopes; usable once the hub is ready. */
  db: Database;
  /** The checked features with their jobs, retention policies and SDK modules, for the parts that run them. */
  registry: FeatureRegistry;
  /** Whether an organization may use a feature or an SDK module. */
  gate: Gate;
  /** Logs a warning by key: the first at once, then one line a minute with the count of its repeats. */
  warnCollapsed: HubLogger["warnCollapsed"];
  /** Adds a step that must finish before the hub is ready; steps run in the order added, after `start()` listens. */
  addReadinessStep: (name: string, run: ReadinessStep["run"]) => void;
  /** Adds work for the stop; hooks run in the order added, after the drain unless `phase` is `before-drain`. */
  addStopHook: (name: string, run: StopHook["run"], options?: { phase?: StopHook["phase"] }) => void;
  start: () => Promise<RunningHub>;
  /** Stops the hub within 25 s; a second call returns the first one's result. */
  stop: () => Promise<StopResult>;
}

/** Node's own clock and timers. */
export const createSystemClock = (): Clock => ({
  now: () => Date.now(),
  setTimeout: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimeout: (handle) => {
    clearTimeout(handle);
  },
});

const announceStarted = (
  log: Logger,
  options: HubOptions,
  started: { url: string; settings: Settings; testSeed: TestSeed | undefined },
): void => {
  const { url, settings, testSeed } = started;
  log.info(
    {
      version: options.version,
      build: options.build,
      features: options.features.map((feature) => feature.name),
      extension: options.extension?.features.map((feature) => feature.name) ?? [],
      settings: summarizeSettings(settings),
      ...testModeFields(url, testSeed),
    },
    "hub.started",
  );
};

// What parts of the server register: steps before ready, and hooks for the stop
const createRegistry = (
  firstSteps: readonly ReadinessStep[],
): Pick<Hub, "addReadinessStep" | "addStopHook"> & {
  steps: ReadinessStep[];
  getPhase: () => Phase;
  /** Aborts when the stop begins, which ends the readiness steps that wait. */
  signal: AbortSignal;
  turnReady: () => void;
  beginStop: () => void;
  /** Refuses further steps: the start has begun, and a step added now could be skipped. */
  sealSteps: () => void;
  hooks: StopHook[];
} => {
  const steps: ReadinessStep[] = [...firstSteps];
  const hooks: StopHook[] = [];
  const aborter = new AbortController();
  let phase: Phase = "starting";
  let isSealed = false;
  const getPhase = (): Phase => phase;
  return {
    steps,
    hooks,
    getPhase,
    signal: aborter.signal,
    turnReady: () => {
      phase = "ready";
    },
    beginStop: () => {
      phase = "stopping";
      aborter.abort();
    },
    sealSteps: () => {
      isSealed = true;
    },
    addReadinessStep: (name, run) => {
      if (isSealed || phase !== "starting") {
        throw new HubStateError("Readiness steps are added before the hub starts");
      }
      steps.push({ name, run });
    },
    addStopHook: (name, run, options = {}) => {
      if (phase === "stopping") {
        throw new HubStateError("Stop hooks are added before the hub stops");
      }
      hooks.push({ name, run, phase: options.phase ?? "after-drain" });
    },
  };
};

const appSettingsOf = (settings: Settings): Pick<AppOptions, "trustProxy" | "publicUrl"> => ({
  trustProxy: settings.trustProxy,
  publicUrl: settings.publicUrl,
});

const loggerOf = (settings: Settings, options: HubOptions, clock: Clock): HubLogger =>
  createLogger({ level: settings.logLevel, format: settings.logFormat, stream: options.logStream, timers: clock });

// A resolver the app gives replaces the session cookie's
const accessOptionsOf = (parts: {
  db: Database;
  options: HubOptions;
  clock: Clock;
  publicUrl: () => string;
  featureParts: FeatureParts;
  events: Events;
  sdk: SdkApi;
  instances: Instances;
  protocols: Protocols;
}): AccessOptions => ({
  db: parts.db,
  events: parts.events,
  features: parts.featureParts.registry.features.map(({ feature }) => feature.name),
  entitlements: parts.featureParts.entitlements,
  addFeatureRoutes: (scope, authorization) => {
    const { registry, gate } = parts.featureParts;
    parts.instances.addRoutes(scope, authorization);
    addFeatureRoutes(scope, {
      registry,
      authorization,
      gate,
      sdk: parts.sdk,
      bus: parts.events.bus,
      now: parts.clock.now,
      protocolApis: parts.protocols.apis,
    });
  },
  publicUrl: parts.publicUrl,
  now: parts.clock.now,
  ...(parts.options.actorResolver === undefined ? {} : { resolveActor: parts.options.actorResolver }),
});

// Runs the readiness steps, then starts the jobs, turns ready and announces the start
const createBecomeReady =
  (parts: {
    lifecycle: ReturnType<typeof createRegistry>;
    jobs: Jobs;
    logger: HubLogger;
    options: HubOptions;
    settings: Settings;
    testSeed: () => TestSeed | undefined;
  }): ((url: string) => Promise<void>) =>
  async (url) => {
    const { lifecycle } = parts;
    await runReadinessSteps(lifecycle.steps, lifecycle.signal);
    lifecycle.signal.throwIfAborted();
    lifecycle.turnReady();
    parts.jobs.start();
    announceStarted(parts.logger.log, parts.options, {
      url,
      settings: { ...parts.settings, publicUrl: url },
      testSeed: parts.testSeed(),
    });
  };

/** What the services that use the features' parts are built from. */
interface ServicesParts {
  app: HubApp;
  settings: Settings;
  db: Database;
  events: Events;
  logger: HubLogger;
  clock: Clock;
  options: HubOptions;
  publicUrl: ReturnType<typeof createPublicUrl>;
  featureParts: FeatureParts;
  lifecycle: ReturnType<typeof createRegistry>;
  testSeed: () => TestSeed | undefined;
}

// The access, the SDK endpoint with the features' protocol modules, and the jobs; the jobs start once the hub is ready
const addServices = (parts: ServicesParts): Jobs => {
  const { app, settings, db, events, logger, clock, featureParts, lifecycle } = parts;
  const keyUses = createKeyUses({ db, now: clock.now });
  const sdk = createSdkResend({ db, bus: events.bus, log: logger.log });
  const instances = createInstances({ db, bus: events.bus, now: clock.now, warnCollapsed: logger.warnCollapsed });
  const jobs = addJobs(
    { settings, db, featureParts, keyUses, instances, sdk, log: logger.log, clock },
    lifecycle.addStopHook,
  );
  const protocols = addProtocols({ featureParts, db, events, sdk, instances, logger, clock }, lifecycle.addStopHook);
  registerHealth(app, lifecycle.getPhase);
  const access = addAccess(
    app,
    accessOptionsOf({
      db,
      options: parts.options,
      clock,
      publicUrl: parts.publicUrl.get,
      featureParts,
      events,
      sdk,
      instances,
      protocols,
    }),
  );
  addSdk(
    {
      app,
      settings,
      access,
      keyUses,
      instances,
      featureParts,
      protocols,
      events,
      logger,
      clock,
      testSeed: parts.testSeed,
    },
    lifecycle.addStopHook,
  );
  return jobs;
};

/** Checks every setting and builds the hub; throws a `ConfigError` with all problems when any is not valid. */
export const createHub = (options: HubOptions): Hub => {
  const settings = loadSettings({ env: options.env, readFile: options.readFile ?? readSecretFile });
  const clock = options.clock ?? createSystemClock();
  const logger = loggerOf(settings, options, clock);
  const app = createApp({ ...appSettingsOf(settings), logger: logger.log, version: options.version });
  const featureParts = createFeatureParts(options, clock);
  const { db, steps } = openDatabase(settings, logger, {
    pgliteSeed: options.pgliteSeed,
    timers: clock,
    registry: featureParts.registry,
  });
  const publicUrl = createPublicUrl(settings.publicUrl);
  const owner = ownerSteps({ settings, db, log: logger.log, publicUrl: publicUrl.get });
  steps.push(...owner.steps);
  const lifecycle = createRegistry(steps);
  const events = addEvents({ log: logger.log, clock }, lifecycle.addStopHook);
  const jobs = addServices({
    app,
    settings,
    db,
    events,
    logger,
    clock,
    options,
    publicUrl,
    featureParts,
    lifecycle,
    testSeed: owner.testSeed,
  });

  const becomeReady = createBecomeReady({ lifecycle, jobs, logger, options, settings, testSeed: owner.testSeed });
  const start = createStart({ app, settings, publicUrl, sealSteps: lifecycle.sealSteps, becomeReady });

  const stop = createStop({ app, hooks: () => lifecycle.hooks, db, logger, clock, beginStop: lifecycle.beginStop });

  return {
    log: logger.log,
    db,
    registry: featureParts.registry,
    gate: featureParts.gate,
    warnCollapsed: logger.warnCollapsed,
    addReadinessStep: lifecycle.addReadinessStep,
    addStopHook: lifecycle.addStopHook,
    start,
    stop,
  };
};
