import { describe, expect, it, vi } from "vitest";

import { chainWork, createSlot, settleSlot } from "../slot.js";

const slotOf = () => createSlot({ orgId: "org-1", environmentId: "env-1" });

describe("a cache slot's work", () => {
  it("runs the pieces one after another, in the order they were added", async () => {
    const slot = slotOf();
    const order: string[] = [];
    chainWork(
      slot,
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        order.push("slow first");
      },
      vi.fn(),
    );
    chainWork(
      slot,
      async () => {
        order.push("then second");
        await Promise.resolve();
      },
      vi.fn(),
    );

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
      vi.fn(),
    );

    const settled = settleSlot(slot);
    chainWork(
      slot,
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
        done.push("after");
      },
      vi.fn(),
    );
    await settled;

    expect(done).toEqual(["before"]);
  });

  it("hands a failure to its handler and rejects the slot with it as the cause", async () => {
    const slot = slotOf();
    const failure = new Error("database down");
    const onFailure = vi.fn();
    chainWork(
      slot,
      async () => {
        await Promise.reject(failure);
      },
      onFailure,
    );

    await expect(settleSlot(slot)).rejects.toMatchObject({ cause: failure });

    expect(onFailure).toHaveBeenCalledWith(failure);
  });

  it("goes on with later work after a piece failed", async () => {
    const slot = slotOf();
    const ran = vi.fn();
    chainWork(
      slot,
      async () => {
        await Promise.reject(new Error("first"));
      },
      vi.fn(),
    );
    chainWork(
      slot,
      async () => {
        ran();
        await Promise.resolve();
      },
      vi.fn(),
    );

    await expect(settleSlot(slot)).rejects.toThrow("could not be loaded");

    expect(ran).toHaveBeenCalledTimes(1);
  });
});
