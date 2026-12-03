import { describe, expect, it, vi } from "vitest";

import { createFakeDatabase, failingWith } from "../../../../../test/db/fake-database.js";
import type { FakeDatabase } from "../../../../../test/db/fake-database.js";
import { createManualClock } from "../../../../../test/server/manual-clock.js";
import type { ManualClock } from "../../../../../test/server/manual-clock.js";
import { createWriter } from "../index.js";
import type { Writer } from "../index.js";

const ORG_A = "0b6f3a52-6a3e-4e55-9d0c-6f1c1d2b8a01";
const ORG_B = "4d1e9c07-21b4-4f0a-8c3e-0a9f7e5d6b02";

interface Warning {
  key: string;
  fields: Record<string, unknown>;
}

interface Setup {
  writer: Writer;
  fake: FakeDatabase;
  clock: ManualClock;
  warnings: Warning[];
}

// The wait before retry n: 100 ms, 200 ms, 400 ms, ...
const doubling = (attempt: number): number => 100 * 2 ** attempt;

const setup = (options: { maxBytes?: number } = {}): Setup => {
  const fake = createFakeDatabase();
  const clock = createManualClock();
  const warnings: Warning[] = [];
  const writer = createWriter({
    transact: fake.transact,
    maxBytes: options.maxBytes ?? 10_485_760,
    timers: clock.clock,
    retryDelayMs: doubling,
    warnCollapsed: (key, fields) => warnings.push({ key, fields }),
  });
  return { writer, fake, clock, warnings };
};

const insertNotes = (writer: Writer, count: number): void => {
  for (let index = 0; index < count; index += 1) {
    writer.insert("notes", ORG_A, { body: `note ${String(index)}` });
  }
};

const SET_ORG = "select set_config('micafox.org_id', $1, true)";

describe("createWriter flushing", () => {
  it("writes nothing before 50 ms, then every organization's rows in one transaction", async () => {
    const { writer, fake, clock } = setup();
    writer.insert("notes", ORG_A, { body: "a1" });
    writer.insert("notes", ORG_B, { body: "b1" });
    writer.insert("notes", ORG_A, { body: "a2" });

    clock.advance(49);
    expect(fake.commits).toEqual([]);
    clock.advance(1);

    await vi.waitFor(() => {
      expect(fake.commits).toHaveLength(1);
    });
    expect(fake.commits[0]).toEqual([
      { sql: SET_ORG, parameters: [ORG_A] },
      {
        sql: 'insert into "notes" ("body", "org_id") values ($1, $2), ($3, $4)',
        parameters: ["a1", ORG_A, "a2", ORG_A],
      },
      { sql: SET_ORG, parameters: [ORG_B] },
      { sql: 'insert into "notes" ("body", "org_id") values ($1, $2)', parameters: ["b1", ORG_B] },
    ]);
  });

  it("flushes at 500 rows without waiting for the 50 ms, and leaves the rest for the next flush", async () => {
    const { writer, fake, clock } = setup();

    insertNotes(writer, 501);

    await vi.waitFor(() => {
      expect(fake.commits).toHaveLength(1);
    });
    expect(fake.commits[0]?.[1]?.parameters).toHaveLength(1000);
    clock.advance(50);
    await vi.waitFor(() => {
      expect(fake.commits).toHaveLength(2);
    });
    expect(fake.commits[1]?.[1]?.parameters).toEqual(["note 500", ORG_A]);
  });

  it("starts the next flush after 50 ms, not at once, when rows keep coming", async () => {
    const { writer, fake, clock } = setup();
    writer.insert("notes", ORG_A, { body: "first" });
    clock.advance(50);
    await vi.waitFor(() => {
      expect(fake.commits).toHaveLength(1);
    });

    writer.insert("notes", ORG_A, { body: "second" });
    clock.advance(49);
    expect(fake.commits).toHaveLength(1);
    clock.advance(1);

    await vi.waitFor(() => {
      expect(fake.commits).toHaveLength(2);
    });
  });

  it("writes only the newest of upserts that share a key", async () => {
    const { writer, fake, clock } = setup();
    writer.upsert("notes", ORG_A, { id: 1, body: "old" }, ["id"]);
    writer.upsert("notes", ORG_A, { id: 1, body: "new" }, ["id"]);

    clock.advance(50);

    await vi.waitFor(() => {
      expect(fake.commits).toHaveLength(1);
    });
    expect(fake.commits[0]?.[1]).toEqual({
      sql:
        'insert into "notes" ("body", "id", "org_id") values ($1, $2, $3) ' +
        'on conflict ("id") do update set "body" = excluded."body"',
      parameters: ["new", 1, ORG_A],
    });
  });

  it("counts what it wrote and what is still queued", async () => {
    const { writer, fake, clock } = setup();
    insertNotes(writer, 3);
    expect(writer.stats()).toMatchObject({ writtenRows: 0, queuedRows: 3 });

    clock.advance(50);

    await vi.waitFor(() => {
      expect(fake.commits).toHaveLength(1);
    });
    expect(writer.stats()).toEqual({
      writtenRows: 3,
      queuedRows: 0,
      queuedBytes: 0,
      droppedRows: { "queue-full": 0, rejected: 0, stopped: 0 },
    });
  });

  it("counts the rows of a flush that has not ended as queued", async () => {
    const { writer, fake, clock } = setup();
    let isStalled = false;
    fake.intercept(async () => {
      isStalled = true;
      await new Promise<never>(() => undefined);
    });
    insertNotes(writer, 2);

    clock.advance(50);

    await vi.waitFor(() => {
      expect(isStalled).toBe(true);
    });
    expect(writer.stats()).toMatchObject({ queuedRows: 2, writtenRows: 0 });
  });

  it("takes an upsert keyed on org_id without the row repeating it", async () => {
    const { writer, fake, clock } = setup();
    writer.upsert("notes", ORG_A, { id: 1, body: "old" }, ["id", "org_id"]);
    writer.upsert("notes", ORG_A, { id: 1, body: "new" }, ["id", "org_id"]);

    clock.advance(50);

    await vi.waitFor(() => {
      expect(fake.commits).toHaveLength(1);
    });
    expect(fake.commits[0]?.[1]?.parameters).toEqual(["new", 1, ORG_A]);
  });

  it("refuses an upsert whose key the row does not set, which is a bug of the caller", () => {
    const { writer } = setup();

    expect(() => {
      writer.upsert("notes", ORG_A, { body: "no id" }, ["id"]);
    }).toThrow(RangeError);
    expect(() => {
      writer.upsert("notes", ORG_A, { id: 1 }, []);
    }).toThrow(RangeError);
  });
});

describe("createWriter limits", () => {
  it("drops and counts rows above the byte limit, with one collapsed warning, and writes the rest", async () => {
    // {"body":"a"} is 12 bytes: two rows fit
    const { writer, fake, clock, warnings } = setup({ maxBytes: 30 });
    writer.insert("notes", ORG_A, { body: "a" });
    writer.insert("notes", ORG_A, { body: "b" });

    writer.insert("notes", ORG_A, { body: "c" });

    expect(writer.stats()).toMatchObject({ queuedRows: 2, queuedBytes: 24 });
    expect(writer.stats().droppedRows["queue-full"]).toBe(1);
    expect(warnings).toEqual([{ key: "db.writer.queue-full", fields: { maxBytes: 30 } }]);
    clock.advance(50);
    await vi.waitFor(() => {
      expect(fake.commits).toHaveLength(1);
    });
    expect(fake.commits[0]?.[1]?.parameters).toEqual(["a", ORG_A, "b", ORG_A]);
  });

  it("drops and counts a row that cannot be turned into JSON instead of throwing into the caller", () => {
    const { writer, warnings } = setup();

    expect(() => {
      writer.insert("notes", ORG_A, { count: 10n });
    }).not.toThrow();

    expect(writer.stats()).toMatchObject({ queuedRows: 0 });
    expect(writer.stats().droppedRows.rejected).toBe(1);
    expect(warnings.map(({ key }) => key)).toEqual(["db.writer.unserializable"]);
  });
});

describe("createWriter while Postgres is down", () => {
  it("keeps the rows, retries with a doubling backoff and writes them once Postgres is back", async () => {
    const { writer, fake, clock, warnings } = setup();
    fake.intercept(() => {
      throw failingWith("57P01");
    });
    writer.insert("notes", ORG_A, { body: "kept" });

    clock.advance(50);
    await vi.waitFor(() => {
      expect(clock.pendingOf(100)).toBe(1);
    });
    clock.advance(100);
    await vi.waitFor(() => {
      expect(clock.pendingOf(200)).toBe(1);
    });
    fake.intercept(undefined);
    clock.advance(200);

    await vi.waitFor(() => {
      expect(fake.commits).toHaveLength(1);
    });
    expect(fake.commits[0]?.[1]?.parameters).toEqual(["kept", ORG_A]);
    expect(writer.stats().droppedRows).toEqual({ "queue-full": 0, rejected: 0, stopped: 0 });
    expect(warnings.map(({ key }) => key)).toEqual(["db.writer.unavailable", "db.writer.unavailable"]);
  });

  it("keeps the order of the rows across a failed flush", async () => {
    const { writer, fake, clock } = setup();
    fake.intercept(() => {
      throw failingWith("08006");
    });
    writer.insert("notes", ORG_A, { body: "first" });
    clock.advance(50);
    await vi.waitFor(() => {
      expect(clock.pendingOf(100)).toBe(1);
    });
    writer.insert("notes", ORG_A, { body: "second" });
    fake.intercept(undefined);

    clock.advance(100);

    await vi.waitFor(() => {
      expect(fake.commits).toHaveLength(1);
    });
    expect(fake.commits[0]?.[1]?.parameters).toEqual(["first", ORG_A, "second", ORG_A]);
  });

  it("retries a failure that is neither the data's nor an outage, such as a missing table, and drops nothing", async () => {
    const { writer, fake, clock, warnings } = setup();
    fake.intercept(() => {
      throw failingWith("42P01");
    });
    writer.insert("missing", ORG_A, { body: "x" });

    clock.advance(50);

    await vi.waitFor(() => {
      expect(clock.pendingOf(100)).toBe(1);
    });
    expect(writer.stats()).toMatchObject({ queuedRows: 1 });
    expect(warnings[0]?.fields).toMatchObject({ rows: 1 });
  });
});

describe("createWriter with rows Postgres rejects", () => {
  it("writes the good rows, drops and counts the rejected one, and warns with the table's name", async () => {
    const { writer, fake, clock, warnings } = setup();
    fake.intercept((statement) => {
      if (statement.parameters.includes("bad")) {
        throw Object.assign(failingWith("23502"), { constraint: "notes_body_check" });
      }
    });
    writer.insert("notes", ORG_A, { body: "a" });
    writer.insert("notes", ORG_A, { body: "bad" });
    writer.insert("notes", ORG_A, { body: "c" });

    clock.advance(50);

    await vi.waitFor(() => {
      expect(writer.stats().writtenRows).toBe(2);
    });
    expect(fake.commits.map((commit) => commit[1]?.parameters)).toEqual([
      ["a", ORG_A],
      ["c", ORG_A],
    ]);
    expect(writer.stats()).toMatchObject({ queuedRows: 0, queuedBytes: 0 });
    expect(writer.stats().droppedRows.rejected).toBe(1);
    expect(warnings).toEqual([
      {
        key: "db.writer.rejected.notes",
        fields: { table: "notes", rows: 1, code: "23502", constraint: "notes_body_check" },
      },
    ]);
  });

  it("never puts the rejected values in the warning", async () => {
    const { writer, fake, clock, warnings } = setup();
    fake.intercept((statement) => {
      if (statement.parameters.includes("secret-value")) {
        throw failingWith("22001");
      }
    });
    writer.insert("notes", ORG_A, { body: "secret-value" });

    clock.advance(50);

    await vi.waitFor(() => {
      expect(warnings).toHaveLength(1);
    });
    expect(JSON.stringify(warnings)).not.toContain("secret-value");
  });
});

describe("createWriter stopping", () => {
  it("writes the queue at once, without waiting for the 50 ms", async () => {
    const { writer, fake } = setup();
    insertNotes(writer, 2);

    await writer.stop();

    expect(fake.commits).toHaveLength(1);
    expect(writer.stats()).toMatchObject({ writtenRows: 2, queuedRows: 0 });
  });

  it("writes a queue of several flushes completely", async () => {
    const { writer, fake } = setup();
    insertNotes(writer, 1200);

    await writer.stop();

    expect(writer.stats().writtenRows).toBe(1200);
    expect(fake.commits.length).toBeGreaterThanOrEqual(3);
  });

  it("writes rows that wait for a retry once Postgres answers again, within the 5 s", async () => {
    const { writer, fake, clock } = setup();
    fake.intercept(() => {
      throw failingWith("57P01");
    });
    writer.insert("notes", ORG_A, { body: "late" });
    clock.advance(50);
    await vi.waitFor(() => {
      expect(clock.pendingOf(100)).toBe(1);
    });
    fake.intercept(undefined);

    const stopping = writer.stop();
    clock.advance(100);

    await stopping;
    expect(writer.stats()).toMatchObject({ writtenRows: 1, queuedRows: 0 });
  });

  it("gives up after 5 s while Postgres is down, and counts the rows it dropped", async () => {
    const { writer, fake, clock } = setup();
    fake.intercept(() => {
      throw failingWith("57P01");
    });
    insertNotes(writer, 3);

    const stopping = writer.stop();
    clock.advance(5000);

    await stopping;
    await vi.waitFor(() => {
      expect(writer.stats().droppedRows.stopped).toBe(3);
    });
    expect(writer.stats()).toMatchObject({ writtenRows: 0, queuedRows: 0, queuedBytes: 0 });
  });

  it("does not wait for a write that never answers", async () => {
    const { writer, fake, clock } = setup();
    fake.intercept(async () => {
      await new Promise<never>(() => undefined);
    });
    insertNotes(writer, 1);

    const stopping = writer.stop();
    clock.advance(5000);

    await expect(stopping).resolves.toBeUndefined();
  });

  it("drops and counts rows queued after the stop", async () => {
    const { writer, fake } = setup();
    await writer.stop();

    writer.insert("notes", ORG_A, { body: "too late" });

    expect(writer.stats().droppedRows.stopped).toBe(1);
    expect(fake.commits).toEqual([]);
  });

  it("starts no timer of its own when nothing is queued", async () => {
    const { writer, clock } = setup();

    await writer.stop();

    expect(clock.pendingOf(5000)).toBe(0);
    expect(clock.pendingOf(50)).toBe(0);
  });
});
