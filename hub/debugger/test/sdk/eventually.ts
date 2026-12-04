import { vi } from "vitest";

/** Runs `check` until it stops throwing, for what the hub does after its answer, such as noticing a closed socket. */
export const eventually = async <T>(check: () => Promise<T> | T): Promise<T> =>
  await vi.waitFor(check, { timeout: 8000, interval: 25 });
