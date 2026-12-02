import { deriveState, isExpired } from "./state.js";
import type { BreakpointFields } from "./state.js";
import type { CaptureLimits } from "../../schema/index.js";

/** The fields a `PATCH` body sets, `undefined` for those it leaves as they are; `file` already normalized. */
export interface FieldChanges {
  enabled: boolean | undefined;
  expiresInMs: number | undefined;
  hitLimit: number | undefined;
  limits: CaptureLimits | undefined;
  file: string | undefined;
  line: number | undefined;
  service: string | null | undefined;
  labels: Readonly<Record<string, string>> | undefined;
}

/** What a change does to a breakpoint: docs/architecture/hub/debugger.md#changing-a-breakpoint. */
export type ChangePlan =
  /** The body names nothing to change. */
  | { kind: "empty" }
  /** Every field it names already has that value: nothing is written, published or resent. */
  | { kind: "unchanged" }
  /** `becomesActive` when the change turns a breakpoint that was not active into an active one. */
  | { kind: "changed"; next: BreakpointFields; becomesActive: boolean };

// `{ maxDepth: 3 }` and the same keys in another order are one value
const sameRecord = (left: Readonly<Record<string, unknown>>, right: Readonly<Record<string, unknown>>): boolean => {
  const leftKeys = Object.keys(left);
  return (
    leftKeys.length === Object.keys(right).length &&
    leftKeys.every((key) => Object.hasOwn(right, key) && left[key] === right[key])
  );
};

const isPlacementChanged = (current: BreakpointFields, next: BreakpointFields): boolean =>
  current.file !== next.file || current.line !== next.line || !sameRecord(current.limits, next.limits);

const isTargetChanged = (current: BreakpointFields, next: BreakpointFields): boolean =>
  current.service !== next.service || !sameRecord(current.labels, next.labels);

// The fields the body names, over the current ones; `limits` and `labels` replace the whole object
const applyChanges = (current: BreakpointFields, changes: FieldChanges, nowMs: number): BreakpointFields => ({
  ...current,
  ...(changes.file === undefined ? {} : { file: changes.file }),
  ...(changes.line === undefined ? {} : { line: changes.line }),
  ...(changes.service === undefined ? {} : { service: changes.service }),
  ...(changes.labels === undefined ? {} : { labels: changes.labels }),
  ...(changes.limits === undefined ? {} : { limits: changes.limits }),
  ...(changes.hitLimit === undefined ? {} : { hitLimit: changes.hitLimit }),
  ...(changes.enabled === undefined ? {} : { enabled: changes.enabled }),
  ...(changes.expiresInMs === undefined ? {} : { expiresAt: new Date(nowMs + changes.expiresInMs) }),
});

const hasChanges = (changes: FieldChanges): boolean =>
  Object.values(changes).some((value: unknown) => value !== undefined);

// Whether the body sets any field to a new value; a new expiry always is one, since the time left counts from now
const isChangedFrom = (current: BreakpointFields, applied: BreakpointFields, changes: FieldChanges): boolean =>
  changes.expiresInMs !== undefined ||
  isPlacementChanged(current, applied) ||
  isTargetChanged(current, applied) ||
  applied.hitLimit !== current.hitLimit ||
  applied.enabled !== current.enabled;

// Extending or enabling a breakpoint whose time ran out: the SDK keeps an expired id expired, so it needs a new one
const isRevived = (current: BreakpointFields, changes: FieldChanges, nowMs: number): boolean =>
  isExpired(current, nowMs) && (changes.expiresInMs !== undefined || (changes.enabled === true && !current.enabled));

/**
 * Plans a person's change of a breakpoint at `nowMs`. Every change grows `revision`. A new `file`, `line` or
 * `limits` grows `generation` and sets `placedGeneration` to it; so does extending or enabling a breakpoint whose
 * time ran out. One change grows `generation` once at most. A new `hitLimit` never does: a `done` breakpoint was
 * removed from the SDK, not expired.
 */
export const planChange = (current: BreakpointFields, changes: FieldChanges, nowMs: number): ChangePlan => {
  if (!hasChanges(changes)) {
    return { kind: "empty" };
  }
  const applied = applyChanges(current, changes, nowMs);
  if (!isChangedFrom(current, applied, changes)) {
    return { kind: "unchanged" };
  }
  const isPlaced = isPlacementChanged(current, applied);
  const generation = isPlaced || isRevived(current, changes, nowMs) ? current.generation + 1 : current.generation;
  const next: BreakpointFields = {
    ...applied,
    generation,
    placedGeneration: isPlaced ? generation : current.placedGeneration,
    revision: current.revision + 1,
  };
  return {
    kind: "changed",
    next,
    becomesActive: deriveState(current, nowMs) !== "active" && deriveState(next, nowMs) === "active",
  };
};
