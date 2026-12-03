/** One row waiting to be written, with what the queue needs to bound and replace it. */
export interface QueuedRow {
  table: string;
  orgId: string;
  row: Readonly<Record<string, unknown>>;
  /** The columns of the unique index an upsert conflicts on; `undefined` for an insert. */
  key: readonly string[] | undefined;
  bytes: number;
}

/** What the queue holds: rows waiting and rows taken for a flush that has not ended. */
export interface QueueSize {
  rows: number;
  bytes: number;
}

/** The rows waiting for a flush, bounded in bytes; see `createQueue`. */
export interface Queue {
  /** Queues a row; false when it does not fit, which leaves the queue as it was. */
  add: (entry: QueuedRow) => boolean;
  /** Takes up to `limit` rows from the front; they still count against the limit until `release` or `restore`. */
  take: (limit: number) => QueuedRow[];
  /** The rows taken were written or dropped: they no longer count. */
  release: (entries: readonly QueuedRow[]) => void;
  /** The rows taken could not be written: they go back to the front, except upserts a newer row has replaced. */
  restore: (entries: readonly QueuedRow[]) => void;
  /** Takes every row waiting out of the queue and releases them. */
  clear: () => QueuedRow[];
  /** Rows and bytes waiting or in a flush. */
  size: () => QueueSize;
  /** Rows waiting, not counting those in a flush. */
  waiting: () => number;
}

type RowId = string | symbol;

// Two upserts conflict when they hit the same row of the same table in the same organization; `org_id` is always
// the organization the row is queued for
const identityOf = (entry: QueuedRow, key: readonly string[]): string =>
  JSON.stringify([
    entry.table,
    entry.orgId,
    key.map((column) => (column === "org_id" ? entry.orgId : entry.row[column])),
  ]);

const totalBytes = (entries: readonly QueuedRow[]): number => entries.reduce((sum, entry) => sum + entry.bytes, 0);

// An insert gets an id of its own, an upsert the identity of its row
const createIdentifier = (): ((entry: QueuedRow) => RowId) => {
  let sequence = 0;
  return (entry) => (entry.key === undefined ? Symbol(`insert ${String(sequence++)}`) : identityOf(entry, entry.key));
};

interface Restored {
  rows: Map<RowId, QueuedRow>;
  /** The bytes of upserts that a newer row replaced while they were being written. */
  supersededBytes: number;
}

// The rows of a failed flush go in front of those queued since, so the order of writes is kept
const putInFront = (
  entries: readonly QueuedRow[],
  waiting: ReadonlyMap<RowId, QueuedRow>,
  identify: (entry: QueuedRow) => RowId,
): Restored => {
  const front = new Map<RowId, QueuedRow>();
  let supersededBytes = 0;
  for (const entry of entries) {
    const id = identify(entry);
    if (entry.key !== undefined && waiting.has(id)) {
      supersededBytes += entry.bytes;
    } else {
      front.set(id, entry);
    }
  }
  return { rows: new Map([...front, ...waiting]), supersededBytes };
};

/**
 * A queue of at most `maxBytes`: a newer upsert replaces the queued one with the same key, in its place, and a row
 * that does not fit is refused. Bytes count until a flush reports its rows, so a slow database cannot grow it.
 */
export const createQueue = (maxBytes: number): Queue => {
  // Insertion order is flush order
  let rows = new Map<RowId, QueuedRow>();
  let counted = 0;
  let inFlight = 0;
  const identify = createIdentifier();

  return {
    add: (entry) => {
      const id = identify(entry);
      const bytesAfter = counted - (rows.get(id)?.bytes ?? 0) + entry.bytes;
      if (bytesAfter > maxBytes) {
        return false;
      }
      rows.set(id, entry);
      counted = bytesAfter;
      return true;
    },
    take: (limit) => {
      const taken: QueuedRow[] = [];
      for (const [id, entry] of rows) {
        if (taken.length === limit) {
          break;
        }
        taken.push(entry);
        rows.delete(id);
      }
      inFlight += taken.length;
      return taken;
    },
    release: (entries) => {
      counted -= totalBytes(entries);
      inFlight -= entries.length;
    },
    restore: (entries) => {
      inFlight -= entries.length;
      const restored = putInFront(entries, rows, identify);
      rows = restored.rows;
      counted -= restored.supersededBytes;
    },
    clear: () => {
      const entries = [...rows.values()];
      rows = new Map();
      counted -= totalBytes(entries);
      return entries;
    },
    size: () => ({ rows: rows.size + inFlight, bytes: counted }),
    waiting: () => rows.size,
  };
};
