import type { BreakpointState, CaptureLimits } from "../../schema/index.js";

/** What the rules of a breakpoint read and write; the row holds more. */
export interface BreakpointFields {
  file: string;
  line: number;
  service: string | null;
  labels: Readonly<Record<string, string>>;
  limits: CaptureLimits;
  hitLimit: number;
  hits: number;
  expiresAt: Date;
  enabled: boolean;
  /** The wire id's generation: a new one makes the SDK place the breakpoint anew. */
  generation: number;
  /** The generation of the last change of `file`, `line` or `limits`; older snapshots are dropped. */
  placedGeneration: number;
  /** Grows on every change a person makes. */
  revision: number;
}

/** Whether the breakpoint's time ran out at `nowMs`. */
export const isExpired = (fields: Pick<BreakpointFields, "expiresAt">, nowMs: number): boolean =>
  fields.expiresAt.getTime() <= nowMs;

/** `disabled`, `expired` and `done` in that order, else `active`: docs/architecture/hub/debugger.md#data. */
export const deriveState = (fields: BreakpointFields, nowMs: number): BreakpointState => {
  if (!fields.enabled) {
    return "disabled";
  }
  if (isExpired(fields, nowMs)) {
    return "expired";
  }
  return fields.hits >= fields.hitLimit ? "done" : "active";
};
