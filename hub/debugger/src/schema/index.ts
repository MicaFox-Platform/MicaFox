// The TypeBox schemas the server and the web entries share ("./schema"): docs/api/hub/debugger.md
import { pageQueryProperties } from "@micafox/hub-core/schema";
import { Type } from "typebox";
import type { Static } from "typebox";

/** The most active breakpoints an environment holds: the most an SDK takes in one list. */
export const MAX_ACTIVE_BREAKPOINTS = 100;
/** The most labels a breakpoint's target names. */
export const MAX_LABELS = 32;
/** The longest `file`, after `./` and a leading `/` are removed. */
export const MAX_FILE_LENGTH = 1024;
export const MIN_EXPIRES_IN_MS = 60_000;
export const MAX_EXPIRES_IN_MS = 86_400_000;
export const DEFAULT_EXPIRES_IN_MS = 3_600_000;
export const MAX_HIT_LIMIT = 1000;
export const DEFAULT_HIT_LIMIT = 100;

const uuid = Type.String({ format: "uuid" });
// Postgres refuses NUL in text, so no stored or compared value may hold one
const text = (maxLength: number): ReturnType<typeof Type.String> =>
  Type.String({ minLength: 1, maxLength, pattern: "^[^\\u0000]*$" });

export const environmentParams = Type.Object({ environmentId: uuid });
export const breakpointParams = Type.Object({ breakpointId: uuid });

/** What a breakpoint's snapshots keep of each value, as the protocol's `CaptureLimits`; `{}` is the SDK's defaults. */
export const captureLimits = Type.Object(
  {
    maxDepth: Type.Optional(Type.Integer({ minimum: 1, maximum: 5 })),
    maxItems: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
    maxStringLength: Type.Optional(Type.Integer({ minimum: 1, maximum: 4096 })),
  },
  { additionalProperties: false },
);

/** A breakpoint's capture limits. */
export type CaptureLimits = Static<typeof captureLimits>;

// A little longer than the limit, which applies once `./` and `/` are removed: breakpoints/file-path.ts
const file = text(MAX_FILE_LENGTH + 64);
const line = Type.Integer({ minimum: 1, maximum: 2_147_483_647 });
const service = Type.Union([text(256), Type.Null()]);
const labels = Type.Record(Type.String({ minLength: 1, maxLength: 256, pattern: "^[^\\u0000]*$" }), text(256), {
  maxProperties: MAX_LABELS,
});
const hitLimit = Type.Integer({ minimum: 1, maximum: MAX_HIT_LIMIT });
const expiresInMs = Type.Integer({ minimum: MIN_EXPIRES_IN_MS, maximum: MAX_EXPIRES_IN_MS });

export const createBody = Type.Object({
  file,
  line,
  service: Type.Optional(service),
  labels: Type.Optional(labels),
  limits: Type.Optional(captureLimits),
  hitLimit: Type.Optional(hitLimit),
  expiresInMs: Type.Optional(expiresInMs),
});

/** What `POST …/environments/{environmentId}/breakpoints` is asked. */
export type CreateRequest = Static<typeof createBody>;

export const changeBody = Type.Object({
  revision: Type.Optional(Type.Integer({ minimum: 1 })),
  enabled: Type.Optional(Type.Boolean()),
  expiresInMs: Type.Optional(expiresInMs),
  hitLimit: Type.Optional(hitLimit),
  limits: Type.Optional(captureLimits),
  file: Type.Optional(file),
  line: Type.Optional(line),
  service: Type.Optional(service),
  labels: Type.Optional(labels),
});

/** What `PATCH …/breakpoints/{breakpointId}` is asked. */
export type ChangeRequest = Static<typeof changeBody>;

const breakpointState = Type.Union([
  Type.Literal("active"),
  Type.Literal("disabled"),
  Type.Literal("expired"),
  Type.Literal("done"),
]);

/** What a breakpoint is now, derived from its fields: docs/architecture/hub/debugger.md#data. */
export type BreakpointState = Static<typeof breakpointState>;

export const listQuery = Type.Object({
  ...pageQueryProperties,
  state: Type.Optional(breakpointState),
  file: Type.Optional(Type.String({ maxLength: MAX_FILE_LENGTH, pattern: "^[^\\u0000]*$" })),
});

/** What `GET …/environments/{environmentId}/breakpoints` is asked. */
export type ListRequest = Static<typeof listQuery>;

const count = Type.Integer({ minimum: 0 });

export const breakpointReply = Type.Object({
  id: uuid,
  environmentId: uuid,
  file: Type.String(),
  line: Type.Integer(),
  service: Type.Union([Type.String(), Type.Null()]),
  labels: Type.Record(Type.String(), Type.String()),
  limits: captureLimits,
  hitLimit: Type.Integer(),
  hits: count,
  dropped: count,
  expiresAt: Type.String({ format: "date-time" }),
  enabled: Type.Boolean(),
  state: breakpointState,
  revision: Type.Integer(),
  createdBy: Type.Object({ id: uuid, name: Type.Optional(Type.String()) }),
  createdAt: Type.String({ format: "date-time" }),
  updatedAt: Type.String({ format: "date-time" }),
  instances: Type.Object({
    active: count,
    error: count,
    pending: count,
    rateLimited: count,
    expired: count,
    unknown: count,
    noAnswer: count,
  }),
});

/** A breakpoint as the API answers it. */
export type BreakpointReply = Static<typeof breakpointReply>;

/** The statuses of the SDK protocol, which the hub counts by name; any other text is `unknown`. */
export const KNOWN_STATUSES = ["pending", "active", "rateLimited", "expired", "error"] as const;

/** A status the SDK protocol knows. */
export type KnownStatus = (typeof KNOWN_STATUSES)[number];

/** The longest `message` of a status the hub keeps; a longer one is cut. */
export const MAX_STATUS_MESSAGE_LENGTH = 1024;

/**
 * What the intake checks of a `breakpointStatus` from the SDK. `status` is free text: a later SDK may report one this
 * hub does not know, which is kept and shown as `unknown`.
 */
export const breakpointStatusMessage = Type.Object({
  type: Type.Literal("breakpointStatus"),
  breakpointId: Type.String({ maxLength: 80 }),
  status: Type.String({ minLength: 1, maxLength: 64 }),
  message: Type.Optional(Type.String()),
});

/** A `breakpointStatus` that passed its schema. */
export type BreakpointStatusMessage = Static<typeof breakpointStatusMessage>;

const statusName = Type.Union([
  Type.Literal("pending"),
  Type.Literal("active"),
  Type.Literal("rateLimited"),
  Type.Literal("expired"),
  Type.Literal("error"),
  Type.Literal("unknown"),
  Type.Literal("noAnswer"),
]);

/** What a status of an instance is shown as: a known one, `unknown`, or `noAnswer`. */
export type StatusName = Static<typeof statusName>;

export const statusesQuery = Type.Object({ ...pageQueryProperties });

/** What `GET …/breakpoints/{breakpointId}/statuses` is asked. */
export type StatusesRequest = Static<typeof statusesQuery>;

export const statusReply = Type.Object({
  instanceId: Type.String(),
  online: Type.Boolean(),
  status: statusName,
  message: Type.Optional(Type.String()),
  current: Type.Boolean(),
  updatedAt: Type.String({ format: "date-time" }),
});

/** The status of one instance as the API answers it. */
export type StatusReply = Static<typeof statusReply>;

/** The summary of a breakpoint's statuses: how many online matching instances are in each. */
export type InstanceCounts = BreakpointReply["instances"];
