import { vi } from "vitest";

// Long enough for what a busy machine may need, such as a PGlite starting while other test files start theirs, and
// shorter than a test's own 10 s, so a wait that never ends fails with the condition it was waiting for
const EVENT_TIMEOUT_MS = 8000;

/**
 * Waits until `condition` stops throwing, for an event the code under test gives no promise for, such as a log line
 * or a closed socket. Unlike `vi.waitFor` alone, which gives up after 1 s, it does not fail a test that is only slow.
 */
export const waitForEvent = async <T>(condition: () => T): Promise<T> =>
  await vi.waitFor(condition, { timeout: EVENT_TIMEOUT_MS, interval: 20 });
