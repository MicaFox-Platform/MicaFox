/** An `expired` status is believed only while the breakpoint has more than this left. */
export const EXPIRED_MIN_LEFT_MS = 5000;

/** The generation of one breakpoint grows at most this often because of an `expired` status. */
export const BUMP_EVERY_MS = 30_000;

/** What decides whether an `expired` status makes the hub place the breakpoint anew. */
export interface BumpInput {
  status: string;
  statusGeneration: number;
  breakpoint: { generation: number; expiresAt: Date };
  nowMs: number;
  /** When the generation last grew for this reason, `undefined` if it never did. */
  lastBumpMs: number | undefined;
}

/**
 * Whether the SDK expired the breakpoint's current generation while the hub still has time left on it, such as after
 * an extension that reached the SDK late: docs/architecture/hub/debugger.md#changing-a-breakpoint.
 */
export const shouldBump = (input: BumpInput): boolean =>
  input.status === "expired" &&
  input.statusGeneration === input.breakpoint.generation &&
  input.breakpoint.expiresAt.getTime() - input.nowMs > EXPIRED_MIN_LEFT_MS &&
  (input.lastBumpMs === undefined || input.nowMs - input.lastBumpMs >= BUMP_EVERY_MS);
