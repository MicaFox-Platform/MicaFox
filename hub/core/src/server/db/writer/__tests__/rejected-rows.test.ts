import { describe, expect, it } from "vitest";

import type { QueuedRow } from "../queue.js";
import { hasFailed, isDataError, settle } from "../rejected-rows.js";

const rowsOf = (...names: string[]): QueuedRow[] =>
  names.map((name) => ({
    table: "notes",
    orgId: "0b6f3a52-6a3e-4e55-9d0c-6f1c1d2b8a01",
    row: { name },
    key: undefined,
    bytes: 1,
  }));

const sqlstate = (code: string): Error => Object.assign(new Error("failed"), { code });

const namesOf = (entries: readonly QueuedRow[]): unknown[] => entries.map((entry) => entry.row.name);

// A database that writes a batch unless it holds one of the bad rows, as one transaction: all or nothing
const databaseRejecting =
  (...bad: string[]) =>
  async (batch: readonly QueuedRow[]): Promise<void> => {
    await Promise.resolve();
    if (batch.some((entry) => bad.includes(String(entry.row.name)))) {
      throw sqlstate("23502");
    }
  };

describe("isDataError", () => {
  it.each(["21000", "22001", "22P02", "23502", "23505"])("takes SQLSTATE %s for the data's fault", (code) => {
    expect(isDataError(sqlstate(code))).toBe(true);
  });

  it.each(["08006", "40001", "42P01", "57P01"])("takes SQLSTATE %s for something a retry may fix", (code) => {
    expect(isDataError(sqlstate(code))).toBe(false);
  });

  it("takes an error without a SQLSTATE, or no error at all, for none of the data's", () => {
    expect(isDataError(new Error("Connection terminated"))).toBe(false);
    expect(isDataError("23505")).toBe(false);
  });
});

describe("settle", () => {
  it("writes every row in one go when none is rejected", async () => {
    const settled = await settle(rowsOf("a", "b", "c"), databaseRejecting());

    expect(namesOf(settled.written)).toEqual(["a", "b", "c"]);
    expect(settled.rejected).toEqual([]);
    expect(hasFailed(settled)).toBe(false);
  });

  it("writes the good rows and returns only the rejected one", async () => {
    const settled = await settle(rowsOf("a", "b", "bad", "d", "e"), databaseRejecting("bad"));

    expect(namesOf(settled.written)).toEqual(["a", "b", "d", "e"]);
    expect(namesOf(settled.rejected.map(({ entry }) => entry))).toEqual(["bad"]);
    expect(settled.pending).toEqual([]);
  });

  it("returns every rejected row with the error Postgres gave for it", async () => {
    const settled = await settle(rowsOf("bad1", "ok", "bad2"), databaseRejecting("bad1", "bad2"));

    expect(namesOf(settled.rejected.map(({ entry }) => entry))).toEqual(["bad1", "bad2"]);
    expect(settled.rejected.map(({ error }) => error)).toEqual([
      expect.objectContaining({ code: "23502" }),
      expect.objectContaining({ code: "23502" }),
    ]);
  });

  it("rejects all rows of a batch that Postgres refuses row by row", async () => {
    const settled = await settle(rowsOf("bad1", "bad2"), databaseRejecting("bad1", "bad2"));

    expect(settled.written).toEqual([]);
    expect(settled.rejected).toHaveLength(2);
  });

  it("leaves the rows pending, untouched, when the failure is not the data's", async () => {
    const down = async (): Promise<void> => {
      await Promise.resolve();
      throw sqlstate("57P01");
    };

    const settled = await settle(rowsOf("a", "b"), down);

    expect(namesOf(settled.pending)).toEqual(["a", "b"]);
    expect(settled.written).toEqual([]);
    expect(hasFailed(settled)).toBe(true);
  });

  it("keeps what it wrote, and leaves the rest pending, when the database goes down mid-split", async () => {
    // Refuses the whole batch for a bad row, writes the first half, then loses the database for the second
    let writes = 0;
    const flaky = async (batch: readonly QueuedRow[]): Promise<void> => {
      await Promise.resolve();
      if (batch.length === 4) {
        throw sqlstate("23502");
      }
      writes += 1;
      if (writes === 2) {
        throw sqlstate("57P01");
      }
    };

    const settled = await settle(rowsOf("a", "b", "c", "d"), flaky);

    expect(namesOf(settled.written)).toEqual(["a", "b"]);
    expect(namesOf(settled.pending)).toEqual(["c", "d"]);
    expect(hasFailed(settled)).toBe(true);
  });

  it("leaves the second half pending when the first fails for another reason", async () => {
    const flaky = async (batch: readonly QueuedRow[]): Promise<void> => {
      await Promise.resolve();
      if (batch.length === 4) {
        throw sqlstate("23502");
      }
      throw sqlstate("08006");
    };

    const settled = await settle(rowsOf("a", "b", "c", "d"), flaky);

    expect(settled.written).toEqual([]);
    expect(namesOf(settled.pending)).toEqual(["a", "b", "c", "d"]);
  });
});
