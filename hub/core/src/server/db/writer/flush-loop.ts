import { FLUSH_ROWS } from "./flush.js";
import type { Queue } from "./queue.js";
import type { Timers } from "../../observability/index.js";

const FLUSH_INTERVAL_MS = 50;

/** What the loop needs: the flush it runs, and time. */
export interface FlushLoopOptions {
  queue: Queue;
  /** Settles with whether the rows it took were decided, `false` when they must be retried. */
  flush: () => Promise<boolean>;
  timers: Timers;
  /** The wait before retry `attempt` (0 first). */
  retryDelayMs: (attempt: number) => number;
  /** True once the stop has given up: the loop ends at once. */
  isGivenUp: () => boolean;
}

/** Runs flushes: one at a time, every 50 ms or at 500 rows, backing off while they fail. */
export interface FlushLoop {
  /** A row was queued. */
  onQueued: () => void;
  /** Flushes until the queue is empty or `isGivenUp`; no timer starts a flush afterwards. */
  drain: () => Promise<void>;
  /** Ends the wait of a drain that is backing off. */
  wake: () => void;
}

// A wait that `wake` ends at once; the timer is cleared either way, so a stop never waits on a leftover timer
const createBackoff = (timers: Timers): { wait: (ms: number) => Promise<void>; wake: () => void } => {
  let current: { timer: NodeJS.Timeout; end: () => void } | undefined;
  return {
    wait: async (ms) => {
      await new Promise<void>((resolve) => {
        const end = (): void => {
          if (current !== undefined) {
            timers.clearTimeout(current.timer);
            current = undefined;
          }
          resolve();
        };
        current = { timer: timers.setTimeout(end, ms), end };
      });
    },
    wake: () => {
      current?.end();
    },
  };
};

// One timer at a time, which is no longer armed once it has fired
const createSlot = (
  timers: Timers,
): { isArmed: () => boolean; arm: (ms: number, run: () => void) => void; cancel: () => void } => {
  let handle: NodeJS.Timeout | undefined;
  return {
    isArmed: () => handle !== undefined,
    arm: (ms, run) => {
      handle = timers.setTimeout(() => {
        handle = undefined;
        run();
      }, ms);
    },
    cancel: () => {
      if (handle !== undefined) {
        timers.clearTimeout(handle);
        handle = undefined;
      }
    },
  };
};

// A flush waits for its interval, goes at once when the queue holds a full flush, and backs off after a failure
const nextDelayMs = (state: {
  failures: number;
  waiting: number;
  retryDelayMs: (attempt: number) => number;
}): number => {
  if (state.failures > 0) {
    return state.retryDelayMs(state.failures - 1);
  }
  return state.waiting >= FLUSH_ROWS ? 0 : FLUSH_INTERVAL_MS;
};

export const createFlushLoop = (options: FlushLoopOptions): FlushLoop => {
  const { queue } = options;
  const slot = createSlot(options.timers);
  let running: Promise<void> | undefined;
  let failures = 0;
  let isDraining = false;
  const backoff = createBackoff(options.timers);

  const schedule = (): void => {
    if (isDraining || slot.isArmed() || running !== undefined || queue.waiting() === 0) {
      return;
    }
    slot.arm(nextDelayMs({ failures, waiting: queue.waiting(), retryDelayMs: options.retryDelayMs }), () => {
      void flushNow();
    });
  };

  // One flush at a time; a caller while one runs joins it
  const flushNow = (): Promise<void> => {
    running ??= options
      .flush()
      .then((isDecided) => {
        failures = isDecided ? 0 : failures + 1;
      })
      .finally(() => {
        running = undefined;
        schedule();
      });
    return running;
  };

  return {
    onQueued: () => {
      if (queue.waiting() >= FLUSH_ROWS && failures === 0 && slot.isArmed()) {
        slot.cancel();
        void flushNow();
        return;
      }
      schedule();
    },
    drain: async () => {
      isDraining = true;
      slot.cancel();
      while (!options.isGivenUp() && (running !== undefined || queue.waiting() > 0)) {
        await flushNow();
        if (failures > 0 && !options.isGivenUp()) {
          await backoff.wait(options.retryDelayMs(failures - 1));
        }
      }
    },
    wake: backoff.wake,
  };
};
