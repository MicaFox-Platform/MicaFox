import { resolveLabels, type Labels } from "./labels.js";
import { isRecord, readEnv, readOption, withPrefix, type Warn } from "./read-field.js";
import type { Environment, Logger, LogLevel } from "../../logger/index.js";

/** `HubConnectorOptions` after resolution: every number has a valid value; the strings have no default. */
export interface ResolvedConnectorOptions {
  url: string | undefined;
  token: string | undefined;
  service: string | undefined;
  /** Lowercase, 7 to 64 hexadecimal characters; `undefined` when not set or not valid. */
  commit: string | undefined;
  labels: Labels;
  buffer: { maxMessages: number; maxBytes: number };
  batch: { maxMessages: number; maxBytes: number; flushIntervalMs: number };
  rateLimit: { bytesPerSecond: number };
  reconnect: { minDelayMs: number; maxDelayMs: number };
  closeTimeoutMs: number;
}

type StringOption = "url" | "token" | "service";

// Only values that differ per deployment have an environment variable (ADR 0003)
const STRING_OPTION_ENV: Readonly<Record<StringOption, string>> = {
  url: "MICAFOX_HUB_URL",
  token: "MICAFOX_TOKEN",
  service: "MICAFOX_SERVICE",
};

// The defaults of docs/api/sdk/connector.md#hubconnector
const DEFAULT_BUFFER_MAX_MESSAGES = 1000;
const DEFAULT_BUFFER_MAX_BYTES = 1_048_576;
const DEFAULT_BATCH_MAX_MESSAGES = 100;
const DEFAULT_BATCH_MAX_BYTES = 65_536;
const DEFAULT_FLUSH_INTERVAL_MS = 100;
const DEFAULT_BYTES_PER_SECOND = 1_048_576;
const DEFAULT_MIN_DELAY_MS = 1000;
const DEFAULT_MAX_DELAY_MS = 30_000;
const DEFAULT_CLOSE_TIMEOUT_MS = 5000;

// setTimeout runs a longer delay after 1 ms and prints a TimeoutOverflowWarning to the host's stderr
const MAX_TIMER_DELAY_MS = 2_147_483_647;
// What a hub accepts in a frame, unless `buffer.maxBytes` is higher: docs/api/protocol.md#hello
const HUB_FRAME_BYTES = 1_048_576;

interface Source {
  env: Environment;
  warn: Warn;
}

type ReadPositiveInteger = (name: string, fallback: number, max?: number) => number;

// A passed value that is invalid skips the environment variable, as an invalid `logLevel` does in the logger
const resolveStringOption = (
  options: object | undefined,
  name: StringOption,
  { env, warn }: Source,
): string | undefined => {
  const value = readOption(options, name, warn);
  if (value === undefined) {
    return readEnv(env, STRING_OPTION_ENV[name]);
  }

  if (typeof value === "string") {
    return value;
  }

  // The value itself is never logged: it may be the token
  warn(`${name} must be a string; it is ignored`);
  return undefined;
};

const COMMIT_ENV = "MICAFOX_COMMIT";
const COMMIT_PATTERN = /^[0-9a-f]{7,64}$/i;

// Like a string option, but only a commit hash is kept, lowercased (ADR 0019); the value is never logged
const resolveCommit = (options: object | undefined, { env, warn }: Source): string | undefined => {
  const option = readOption(options, "commit", warn);
  if (option !== undefined && typeof option !== "string") {
    warn("commit must be a string; it is ignored");
    return undefined;
  }

  const name = option === undefined ? COMMIT_ENV : "commit";
  const value = option ?? readEnv(env, COMMIT_ENV);
  if (value === undefined) {
    return undefined;
  }

  if (!COMMIT_PATTERN.test(value)) {
    warn(`${name} must be 7 to 64 hexadecimal characters; it is ignored`);
    return undefined;
  }

  return value.toLowerCase();
};

const isGroup = (value: unknown): value is object => {
  try {
    return isRecord(value) && !Array.isArray(value);
  } catch {
    // Array.isArray throws on a revoked Proxy, which a plain-JavaScript app could pass: it is no group
    return false;
  }
};

// An option group such as `buffer`: anything but an object, an array included, logs a warning, and its defaults are
// used
const readGroup = (options: object | undefined, name: string, warn: Warn): object | undefined => {
  const value = readOption(options, name, warn);
  if (value === undefined || isGroup(value)) {
    return value;
  }

  warn(`${name} must be an object; using its defaults`);
  return undefined;
};

// Reads the number fields of `fields`; anything but a finite integer of at least 1, and of at most `max` when one is
// given, logs a warning, and the default is used
const createPositiveIntegerReader =
  (fields: object | undefined, warn: Warn): ReadPositiveInteger =>
  (name, fallback, max) => {
    const value = readOption(fields, name, warn);
    if (value === undefined) {
      return fallback;
    }

    if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
      warn(`${name} must be an integer of at least 1; using ${String(fallback)}`);
      return fallback;
    }

    if (max !== undefined && value > max) {
      warn(`${name} must be at most ${String(max)}; using ${String(fallback)}`);
      return fallback;
    }

    return value;
  };

const createGroupReader = (options: object | undefined, name: string, warn: Warn): ReadPositiveInteger =>
  createPositiveIntegerReader(readGroup(options, name, warn), withPrefix(name, warn));

const resolveReconnect = (options: object | undefined, warn: Warn): ResolvedConnectorOptions["reconnect"] => {
  const reconnect = createGroupReader(options, "reconnect", warn);
  const minDelayMs = reconnect("minDelayMs", DEFAULT_MIN_DELAY_MS, MAX_TIMER_DELAY_MS);
  const maxDelayMs = reconnect("maxDelayMs", DEFAULT_MAX_DELAY_MS, MAX_TIMER_DELAY_MS);
  if (minDelayMs <= maxDelayMs) {
    return { minDelayMs, maxDelayMs };
  }

  warn(
    "reconnect.minDelayMs must not exceed reconnect.maxDelayMs; " +
      `using ${String(DEFAULT_MIN_DELAY_MS)} and ${String(DEFAULT_MAX_DELAY_MS)}`,
  );
  return { minDelayMs: DEFAULT_MIN_DELAY_MS, maxDelayMs: DEFAULT_MAX_DELAY_MS };
};

// A batch is written as one frame, which a hub may refuse above 1 MiB, or above `buffer.maxBytes` when that is higher
const limitBatchBytes = (maxBytes: number, bufferMaxBytes: number, warn: Warn): number => {
  const limit = Math.max(HUB_FRAME_BYTES, bufferMaxBytes);
  if (maxBytes <= limit) {
    return maxBytes;
  }

  warn(`batch.maxBytes must be at most ${String(limit)}; using ${String(limit)}`);
  return limit;
};

/**
 * Resolves each option once: the passed value, then its environment variable, then the default (ADR 0003). An
 * invalid value logs a warning through `warn` and its default is used; nothing here throws.
 */
export const resolveOptions = (options: object | undefined, source: Source): ResolvedConnectorOptions => {
  const { env, warn } = source;
  const buffer = createGroupReader(options, "buffer", warn);
  const batch = createGroupReader(options, "batch", warn);
  const rateLimit = createGroupReader(options, "rateLimit", warn);
  const resolved: ResolvedConnectorOptions = {
    url: resolveStringOption(options, "url", source),
    token: resolveStringOption(options, "token", source),
    service: resolveStringOption(options, "service", source),
    commit: resolveCommit(options, source),
    labels: resolveLabels(readOption(options, "labels", warn), env, warn),
    buffer: {
      maxMessages: buffer("maxMessages", DEFAULT_BUFFER_MAX_MESSAGES),
      maxBytes: buffer("maxBytes", DEFAULT_BUFFER_MAX_BYTES),
    },
    batch: {
      maxMessages: batch("maxMessages", DEFAULT_BATCH_MAX_MESSAGES),
      maxBytes: batch("maxBytes", DEFAULT_BATCH_MAX_BYTES),
      flushIntervalMs: batch("flushIntervalMs", DEFAULT_FLUSH_INTERVAL_MS, MAX_TIMER_DELAY_MS),
    },
    rateLimit: { bytesPerSecond: rateLimit("bytesPerSecond", DEFAULT_BYTES_PER_SECOND) },
    reconnect: resolveReconnect(options, warn),
    closeTimeoutMs: createPositiveIntegerReader(options, warn)(
      "closeTimeoutMs",
      DEFAULT_CLOSE_TIMEOUT_MS,
      MAX_TIMER_DELAY_MS,
    ),
  };
  const maxBytes = limitBatchBytes(resolved.batch.maxBytes, resolved.buffer.maxBytes, warn);
  return { ...resolved, batch: { ...resolved.batch, maxBytes } };
};

/** The options of `HubConnector`; every field is optional (docs/api/sdk/connector.md#hubconnectoroptions). */
export interface HubConnectorOptions {
  url?: string;
  token?: string;
  service?: string;
  commit?: string;
  labels?: Record<string, string>;
  logger?: Logger;
  logLevel?: LogLevel;
  buffer?: { maxMessages?: number; maxBytes?: number };
  batch?: { maxMessages?: number; maxBytes?: number; flushIntervalMs?: number };
  rateLimit?: { bytesPerSecond?: number };
  reconnect?: { minDelayMs?: number; maxDelayMs?: number };
  closeTimeoutMs?: number;
}
