import type { CacheAccess } from "./index.js";
import { MAX_EXPIRES_IN_MS } from "../../schema/index.js";
import { findBreakpoint, listForCache } from "../breakpoints/index.js";
import type { BreakpointRow } from "../breakpoints/index.js";

/**
 * One environment: what it holds, and the work that keeps it current, one piece after another so a later change is
 * never overwritten by an earlier one that finished last.
 */
export interface Slot {
  orgId: string;
  environmentId: string;
  rows: Map<string, BreakpointRow>;
  tail: Promise<void>;
  /** What made the load fail, which `ready` rethrows; `undefined` while it is sound. */
  failure: unknown;
  /** A change could not be read: the rows still serve, and the next `ready` loads them all again. */
  isStale: boolean;
}

/** An empty slot that has loaded nothing. */
export const createSlot = (scope: { orgId: string; environmentId: string }): Slot => ({
  orgId: scope.orgId,
  environmentId: scope.environmentId,
  rows: new Map(),
  tail: Promise.resolve(),
  failure: undefined,
  isStale: false,
});

// A breakpoint that ran out more than 24 h ago is no longer kept: no list holds it, and its statuses are old
const isKept = (row: BreakpointRow, nowMs: number): boolean => row.expiresAt.getTime() > nowMs - MAX_EXPIRES_IN_MS;

/** Loads the environment's breakpoints with their counters, all at once, so readers never see a half-loaded slot. */
export const loadSlot = async (access: Pick<CacheAccess, "forOrg" | "now">, slot: Slot): Promise<void> => {
  const expiresAfter = new Date(access.now() - MAX_EXPIRES_IN_MS);
  const rows = await access.forOrg(
    slot.orgId,
    async (trx) => await listForCache(trx, { environmentId: slot.environmentId, expiresAfter }),
  );
  slot.rows = new Map(rows.map((row) => [row.id, row]));
  slot.isStale = false;
};

/** Reads one breakpoint again; answers `true` when the slot lost it: deleted, moved away or out of time. */
export const reloadBreakpoint = async (
  access: Pick<CacheAccess, "forOrg" | "now">,
  slot: Slot,
  breakpointId: string,
): Promise<boolean> => {
  const row = await access.forOrg(slot.orgId, async (trx) => await findBreakpoint(trx, breakpointId));
  if (row?.environmentId === slot.environmentId && isKept(row, access.now())) {
    slot.rows.set(breakpointId, row);
    return false;
  }
  return slot.rows.delete(breakpointId);
};

/** Drops the breakpoints that ran out more than 24 h ago; answers their ids. O(breakpoints of the slot). */
export const dropExpired = (slot: Slot, nowMs: number): string[] => {
  const dropped = [...slot.rows.values()].filter((row) => !isKept(row, nowMs)).map((row) => row.id);
  for (const breakpointId of dropped) {
    slot.rows.delete(breakpointId);
  }
  return dropped;
};

/** Adds a piece of work after the slot's others; one that fails is handed to `onFailure`, which drops the slot. */
export const chainWork = (slot: Slot, work: () => Promise<void>, onFailure: (error: unknown) => void): void => {
  slot.tail = slot.tail.then(work).catch((error: unknown) => {
    slot.failure ??= error;
    onFailure(error);
  });
};

/** Settles once the work added so far has finished; rejects when the slot failed to load. */
export const settleSlot = async (slot: Slot): Promise<void> => {
  await slot.tail;
  if (slot.failure !== undefined) {
    throw new Error("The breakpoints of the environment could not be loaded", { cause: slot.failure });
  }
};
