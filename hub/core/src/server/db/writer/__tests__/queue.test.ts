import { describe, expect, it } from "vitest";

import { createQueue } from "../queue.js";
import type { Queue, QueuedRow } from "../queue.js";

const ORG = "0b6f3a52-6a3e-4e55-9d0c-6f1c1d2b8a01";

const insert = (body: string, bytes = 10): QueuedRow => ({
  table: "notes",
  orgId: ORG,
  row: { body },
  key: undefined,
  bytes,
});

const upsert = (id: number, body: string, bytes = 10): QueuedRow => ({
  table: "notes",
  orgId: ORG,
  row: { id, body },
  key: ["id"],
  bytes,
});

const bodiesOf = (entries: readonly QueuedRow[]): unknown[] => entries.map((entry) => entry.row.body);

const queueOf = (maxBytes: number, entries: readonly QueuedRow[]): Queue => {
  const queue = createQueue(maxBytes);
  entries.forEach((entry) => queue.add(entry));
  return queue;
};

describe("createQueue", () => {
  it("hands rows out in the order they were queued, at most the limit at a time", () => {
    const queue = queueOf(1000, [insert("a"), insert("b"), insert("c")]);

    expect(bodiesOf(queue.take(2))).toEqual(["a", "b"]);
    expect(bodiesOf(queue.take(2))).toEqual(["c"]);
  });

  it("replaces a queued upsert of the same table, organization and key, in its place", () => {
    const queue = queueOf(1000, [upsert(1, "old"), insert("between"), upsert(1, "new")]);

    expect(bodiesOf(queue.take(10))).toEqual(["new", "between"]);
  });

  it("keeps upserts of other keys, tables or organizations apart", () => {
    const otherTable: QueuedRow = { ...upsert(1, "other table"), table: "tasks" };
    const otherOrg: QueuedRow = { ...upsert(1, "other org"), orgId: "4d1e9c07-21b4-4f0a-8c3e-0a9f7e5d6b02" };
    const queue = queueOf(1000, [upsert(1, "a"), upsert(2, "b"), otherTable, otherOrg]);

    expect(queue.waiting()).toBe(4);
  });

  it("takes org_id in a key for the organization the row is queued for", () => {
    const queue = queueOf(1000, [upsert(1, "old"), { ...upsert(1, "new"), key: ["id", "org_id"] }]);
    const sameOrg = queueOf(1000, [
      { ...upsert(1, "old"), key: ["id", "org_id"] },
      { ...upsert(1, "new"), key: ["id", "org_id"] },
    ]);

    expect(queue.waiting()).toBe(2);
    expect(bodiesOf(sameOrg.take(10))).toEqual(["new"]);
  });

  it("never replaces an insert", () => {
    const queue = queueOf(1000, [insert("same"), insert("same")]);

    expect(queue.waiting()).toBe(2);
  });

  it("refuses a row that would pass the byte limit and keeps what it holds", () => {
    const queue = createQueue(25);
    queue.add(insert("a", 10));
    queue.add(insert("b", 10));

    const isQueued = queue.add(insert("c", 10));

    expect(isQueued).toBe(false);
    expect(queue.size()).toEqual({ rows: 2, bytes: 20 });
  });

  it("counts only the difference when an upsert replaces a queued row", () => {
    const queue = createQueue(25);
    queue.add(upsert(1, "small", 10));

    const isQueued = queue.add(upsert(1, "bigger", 20));

    expect(isQueued).toBe(true);
    expect(queue.size()).toEqual({ rows: 1, bytes: 20 });
  });

  it("counts the rows of a flush in progress against the limit until they are released", () => {
    const queue = queueOf(25, [insert("a"), insert("b")]);
    const taken = queue.take(2);

    expect(queue.size()).toEqual({ rows: 2, bytes: 20 });
    expect(queue.add(insert("c", 10))).toBe(false);
    queue.release(taken);
    expect(queue.add(insert("c", 10))).toBe(true);
  });

  it("puts rows that could not be written back in front of the newer ones", () => {
    const queue = queueOf(1000, [insert("a"), insert("b")]);
    const taken = queue.take(2);
    queue.add(insert("c"));

    queue.restore(taken);

    expect(bodiesOf(queue.take(10))).toEqual(["a", "b", "c"]);
  });

  it("drops a restored upsert that a newer one has replaced meanwhile, and its bytes", () => {
    const queue = queueOf(1000, [upsert(1, "old"), insert("b")]);
    const taken = queue.take(2);
    queue.add(upsert(1, "new"));

    queue.restore(taken);

    expect(queue.size().bytes).toBe(20);
    expect(bodiesOf(queue.take(10))).toEqual(["b", "new"]);
  });

  it("empties itself and releases the bytes on clear", () => {
    const queue = queueOf(1000, [insert("a"), insert("b")]);

    const cleared = queue.clear();

    expect(bodiesOf(cleared)).toEqual(["a", "b"]);
    expect(queue.size()).toEqual({ rows: 0, bytes: 0 });
  });
});
