import type { Message } from "@micafox/protocol";
import type { FastifyRequest } from "fastify";
import type { Transaction } from "kysely";
import type { Logger } from "pino";

import type { EntitlementSource, OrgContext } from "../access/index.js";
import type { HubApp } from "../app/index.js";
import type { HubTables, Migration, Writer } from "../db/index.js";
import type { HubEvent } from "../events/index.js";
import type { Timers } from "../observability/index.js";

/** What the SDK endpoint knows of a connected instance, as it hands it to a feature's protocol module. */
export interface SdkSession {
  orgId: string;
  projectId: string;
  environmentId: string;
  instanceId: string;
  /** The `service` of its `hello`, as sent. */
  service: string | undefined;
  /** The `labels` of its `hello`, as sent. */
  labels: Readonly<Record<string, string>>;
}

/** An instance this replica holds a session for, as a feature may read it. */
export interface OnlineInstanceView {
  instanceId: string;
  service: string | undefined;
  labels: Readonly<Record<string, string>>;
  /** The modules its session agreed on. */
  modules: readonly string[];
}

/** An event a protocol module announces: it carries its organization, since no request or actor holds one. */
export interface ProtocolEvent extends FeatureEvent {
  orgId: string;
}

/** What a feature's protocol module asks of the hub: docs/architecture/hub/features.md#server-part. */
export interface ProtocolAccess {
  /** Runs `run` in a transaction that sees and writes only the rows of `orgId`: `db.forOrg(orgId, run)`. */
  forOrg: <T>(orgId: string, run: (db: Transaction<HubTables>) => Promise<T>) => Promise<T>;
  /** The write queue: docs/architecture/hub/database.md#writing-in-batches. */
  writer: Pick<Writer, "insert" | "upsert">;
  /** Publishes `event` once its change has committed, by the system; throws `FeatureEventError` for a type that is not the feature's own. */
  publish: (event: ProtocolEvent) => void;
  /** Calls `listener` with every event of the feature, on every replica, its own included; returns its unsubscribe. */
  subscribe: (listener: (event: HubEvent) => void) => () => void;
  /** The hub's clock in milliseconds, which tests control. */
  now: () => number;
  timers: Timers;
  /** The hub's logger with the module bound. */
  log: Logger;
  /** Logs a warning by key: the first at once, then one line a minute with the count of its repeats. */
  warnCollapsed: (key: string, fields: Record<string, unknown>, message: string) => void;
  sdk: SdkApi;
  instances: {
    /** The instances of the environment this replica holds a session for, in no order. */
    online: (environmentId: string) => readonly OnlineInstanceView[];
  };
}

/** The running SDK module of a feature: `state` brings an instance up to date, `onMessage` handles its messages. */
export interface ProtocolModule {
  /** The module name of the messages, unique across the hub. */
  module: string;
  state: (session: SdkSession) => Promise<readonly Message[]>;
  onMessage: (session: SdkSession, message: Message) => Promise<void>;
  /** Called when the hub stops, after the sessions have closed and before the write queue is written. */
  stop?: () => Promise<void>;
  /** What the feature's routes read through `FeatureAccess.protocolApi`; the hub never looks inside. */
  api?: unknown;
}

/** The SDK module a feature serves: the hub calls `create` once, when it is built. */
export interface ProtocolDefinition {
  /** The module name of the messages, unique across the hub. */
  module: string;
  create: (access: ProtocolAccess) => Omit<ProtocolModule, "module">;
}

/** What a feature may ask of the SDK endpoint: docs/architecture/hub/sdk-endpoint.md#resending-the-state. */
export interface SdkApi {
  /**
   * Sends `state(session)` of `module` again to the instances of the environment that agreed on it. Call it once the
   * change has committed. It never throws: a resend that fails is logged, and the next one or the reconnect heals it.
   */
  resend: (environmentId: string, module: string) => Promise<void>;
}

/** What a job's run gets for one organization: docs/architecture/hub/server.md#jobs. */
export interface JobContext {
  orgId: string;
  /** Aborts when the run reaches its time limit or the hub stops: end the work at the next safe point. */
  signal: AbortSignal;
  /** The hub's logger with the job and the organization bound. */
  log: Logger;
  /** Runs `run` in a transaction that sees and writes only the rows of `orgId`: `db.forOrg(orgId, run)`. */
  forOrg: <T>(run: (db: Transaction<HubTables>) => Promise<T>) => Promise<T>;
  sdk: SdkApi;
}

/** Work a feature repeats; the scheduler runs it every `everyMs` for each organization that may use the feature. */
export interface FeatureJob {
  /** Unique across the hub. */
  name: string;
  /** At most 2³¹ − 1 ms, about 24 days, the longest a timer waits. */
  everyMs: number;
  run: (context: JobContext) => Promise<void>;
}

/** What one batch of a retention policy gets: docs/architecture/hub/database.md#keeping-data-within-bounds. */
export interface RetentionContext {
  orgId: string;
  /** Delete the organization's rows older than this. */
  olderThan: Date;
  /** Delete at most this many rows; the runner calls again while a batch deletes `limit`. */
  limit: number;
  /** A `db.system` transaction, which sees every organization's rows: filter by `orgId`. */
  db: Transaction<HubTables>;
}

/** How long a feature keeps its data; `run` deletes one batch of what is too old and returns how many rows it deleted. */
export interface RetentionPolicy {
  /** Unique across the hub; an operator overrides the default with `MICAFOX_RETENTION_<NAME>_DAYS`. */
  name: string;
  maxAgeDays: number;
  run: (context: RetentionContext) => Promise<number>;
}

/** An event a feature announces: the hub adds the organization and the actor from the context it is given. */
export interface FeatureEvent {
  /** `<feature>.<noun>.<verb>`, always of the feature that publishes it. */
  type: string;
  environmentId?: string;
  /** Ids only, as hints of what to reload: never a secret or a content. */
  data: Record<string, unknown>;
}

/**
 * What a feature's routes get for an organization. Each call is the core's own, and the gate of an extension's
 * feature sits inside it: an organization without the entitlement is 403 `entitlement-required`.
 */
export interface FeatureAccess {
  /** The context of organization `orgId`; 404 for a non-member, so nothing says the organization exists. */
  inOrganization: (request: FastifyRequest, orgId: string) => Promise<OrgContext>;
  /** Runs `run` in the first organization of the actor that holds what it looks for (`undefined` means none). */
  inOwningOrg: <T>(
    request: FastifyRequest,
    run: (db: Transaction<HubTables>, context: OrgContext) => Promise<T | undefined>,
  ) => Promise<T>;
  /** 403 `forbidden` unless the actor may do `action` in the organization of `context`. */
  requireCan: (context: OrgContext, action: string) => void;
  /**
   * Publishes `event` in the organization of `context`, by its actor; call it once the change has committed. Throws
   * `FeatureEventError` for a type that is not the feature's own.
   */
  publish: (context: OrgContext, event: FeatureEvent) => void;
  /**
   * The names of the users among `userIds` who are members of the organization of `context`, read through `db`, the
   * transaction of that organization; a user who is not a member is left out.
   */
  memberNames: (
    db: Transaction<HubTables>,
    context: OrgContext,
    userIds: readonly string[],
  ) => Promise<ReadonlyMap<string, string>>;
  /** The hub's clock in milliseconds, which tests control. */
  now: () => number;
  sdk: SdkApi;
  /** The `api` of the feature's own protocol module; `undefined` when it has none. */
  protocolApi: unknown;
}

/** A feature published an event whose type is not `<feature>.…`. */
export class FeatureEventError extends Error {
  constructor(feature: string, type: string) {
    super(`The feature ${feature} may publish only ${feature}.* events, not ${type}`);
    this.name = "FeatureEventError";
  }
}

/** A feature's routes: a Fastify plugin the hub registers encapsulated under the feature's path. */
export type FeatureRoutes = (app: HubApp, access: FeatureAccess) => void | Promise<void>;

/** A package's part of the hub: docs/architecture/hub/features.md#server-part. */
export interface Feature {
  /** Lowercase letters, digits and dashes; unique. Routes sit under `/api/v1/<name>`, events are `<name>.*`. */
  name: string;
  server: FeatureRoutes;
  /** UI-only routes under `/api/internal/<name>`, not public API. */
  internal?: FeatureRoutes;
  /** Migration modules in order, forward-only; they run as the package `<name>`. */
  migrations?: readonly Migration[];
  jobs?: readonly FeatureJob[];
  retention?: readonly RetentionPolicy[];
  protocol?: ProtocolDefinition;
}

/** A feature of the extension: the hub serves it to the organizations that have its entitlement. */
export type ExtensionFeature = Feature & { entitlement: string };

/** The paid features of `ee/` and where their entitlements come from. */
export interface Extension {
  features: readonly ExtensionFeature[];
  sources: readonly EntitlementSource[];
}

/** Declares a feature; the hub checks it at start. */
export const defineFeature = <T extends Feature>(feature: T): T => feature;

/** Declares the extension: features with an `entitlement`, and the sources of the entitlements, none in S2. */
export const defineExtension = (extension: {
  features: readonly ExtensionFeature[];
  sources?: readonly EntitlementSource[];
}): Extension => ({ features: extension.features, sources: extension.sources ?? [] });
