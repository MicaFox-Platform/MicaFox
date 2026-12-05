import { describe, expect, it } from "vitest";

import { chainWork, createSlot, settleSlot } from "../slot.js";

const slotOf = () => createSlot({ orgId: "org-1", environmentId: "env-1" });

const ignoreFailure = (): void => undefined;

// One turn of the event loop: every piece of work that could start by now has started
const nextTurn = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

describe("a cache slot's work", () => {
  it("runs the pieces one after another, in the order they were added", async () => {
    const slot = slotOf();
    const order: string[] = [];
    const firstMayEnd = Promise.withResolvers<undefined>();
    chainWork(
      slot,
      async () => {
        await firstMayEnd.promise;
        order.push("slow first");
      },
      ignoreFailure,
    );
    chainWork(
      slot,
      async () => {
        order.push("then second");
        await Promise.resolve();
      },
      ignoreFailure,
    );

    await nextTurn();
    firstMayEnd.resolve(undefined);
    await settleSlot(slot);

    expect(order).toEqual(["slow first", "then second"]);
  });

  it("settles after the work added before it was asked, not after work added later", async () => {
    const slot = slotOf();
    const done: string[] = [];
    chainWork(
      slot,
      async () => {
        await Promise.resolve();
        done.push("before");
      },
      ignoreFailure,
    );

    const settled = settleSlot(slot);
    // Never ends: a slot that waited for it would never settle, and the test would time out
    const laterMayEnd = Promise.withResolvers<undefined>();
    chainWork(
      slot,
      async () => {
        await laterMayEnd.promise;
        done.push("after");
      },
      ignoreFailure,
    );
    await settled;

    expect(done).toEqual(["before"]);
  });

  it("hands a failure to its handler and rejects the slot with it as the cause", async () => {
    const slot = slotOf();
    const failure = new Error("database down");
    const handled: unknown[] = [];
    chainWork(
      slot,
      async () => {
        await Promise.reject(failure);
      },
      (error) => {
        handled.push(error);
      },
    );

    await expect(settleSlot(slot)).rejects.toMatchObject({ cause: failure });

    expect(handled).toEqual([failure]);
  });

  it("goes on with later work after a piece failed", async () => {
    const slot = slotOf();
    const ran: string[] = [];
    chainWork(
      slot,
      async () => {
        await Promise.reject(new Error("first"));
      },
      ignoreFailure,
    );
    chainWork(
      slot,
      async () => {
        ran.push("later");
        await Promise.resolve();
      },
      ignoreFailure,
    );

    await expect(settleSlot(slot)).rejects.toThrow("could not be loaded");

    expect(ran).toEqual(["later"]);
  });
});
