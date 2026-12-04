import { randomUUID } from "node:crypto";

/** A breakpoint of a `breakpoints` message, as the hub sent it. */
export interface ListedBreakpoint {
  id: string;
  file: string;
  line: number;
  expiresInMs: number;
  limits?: Record<string, number>;
}

/** What a test sets of its instance's `hello`. */
export interface InstanceOptions {
  /** The instance's id; a new one by default, the same one to connect an instance again. */
  instanceId?: string;
  service?: string;
  labels?: Record<string, string>;
  /** The modules of the `hello`; the debugger by default. */
  modules?: string[];
}

/** An SDK instance connected to the hub, speaking the protocol as a connector does. */
export interface SdkInstance {
  instanceId: string;
  /** Every message the hub sent it, in order. */
  received: Array<Record<string, unknown>>;
  /** The breakpoints of each `breakpoints` message so far, in order. */
  lists: () => ListedBreakpoint[][];
  /** Settles with every list so far once `count` have arrived; rejects after 8 s. */
  waitForLists: (count: number) => Promise<ListedBreakpoint[][]>;
  /** Sends any message as it is. */
  send: (message: Record<string, unknown>) => void;
  /** Sends a `breakpointStatus`; `breakpointId` is the wire id. */
  sendStatus: (status: { breakpointId: string; status: string; message?: string }) => void;
  close: () => Promise<void>;
}

const WAIT_MS = 8000;

const open = async (socket: WebSocket): Promise<void> => {
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener("open", () => {
      resolve();
    });
    socket.addEventListener("error", () => {
      reject(new Error("The SDK connection to the test hub failed"));
    });
  });
};

// The messages the hub sends a socket, kept in order, and what waits for them
const listen = (
  socket: WebSocket,
): { received: Array<Record<string, unknown>>; onMessage: (listener: () => void) => () => void } => {
  const received: Array<Record<string, unknown>> = [];
  const listeners = new Set<() => void>();
  socket.addEventListener("message", (event) => {
    received.push(JSON.parse(String(event.data)) as Record<string, unknown>);
    listeners.forEach((listener) => {
      listener();
    });
  });
  return {
    received,
    onMessage: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

const helloOf = (instanceId: string, options: InstanceOptions): string =>
  JSON.stringify({
    version: 1,
    type: "hello",
    instanceId,
    ...(options.service === undefined ? {} : { service: options.service }),
    labels: options.labels ?? {},
    hostname: "test-host",
    pid: 1,
    sdk: { name: "@micafox/sdk", version: "0.1.0" },
    runtime: { name: "node", version: process.versions.node },
    modules: options.modules ?? ["debugger"],
  });

/** Connects an instance to the hub at `url`; in test mode a connection without a key joins the seeded environment. */
export const connectInstance = async (url: string, options: InstanceOptions = {}): Promise<SdkInstance> => {
  const socket = new WebSocket(`${url.replace(/^http/, "ws")}/sdk`);
  const instanceId = options.instanceId ?? randomUUID();
  const { received, onMessage } = listen(socket);
  const closed = new Promise<void>((resolve) => {
    socket.addEventListener("close", () => {
      resolve();
    });
  });
  await open(socket);
  socket.send(helloOf(instanceId, options));
  const lists = (): ListedBreakpoint[][] =>
    received
      .filter((message) => message.type === "breakpoints")
      .map((message) => message.breakpoints as ListedBreakpoint[]);
  return {
    instanceId,
    received,
    lists,
    waitForLists: async (count) =>
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          stop();
          reject(new Error(`Waited ${String(WAIT_MS)} ms for ${String(count)} lists, got ${String(lists().length)}`));
        }, WAIT_MS);
        const check = (): void => {
          if (lists().length >= count) {
            clearTimeout(timer);
            stop();
            resolve(lists());
          }
        };
        const stop = onMessage(check);
        check();
      }),
    send: (message) => {
      socket.send(JSON.stringify(message));
    },
    sendStatus: (status) => {
      socket.send(JSON.stringify({ version: 1, module: "debugger", type: "breakpointStatus", ...status }));
    },
    // Closing twice is fine: the file's hook closes what a test already closed
    close: async () => {
      socket.close();
      await closed;
    },
  };
};
