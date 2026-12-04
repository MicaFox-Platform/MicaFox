import { afterEach } from "vitest";

import { connectInstance } from "./sdk-instance.js";
import type { InstanceOptions, SdkInstance } from "./sdk-instance.js";
import type { DebuggerHub } from "../server/debugger-hub.js";

/** What a test file that connects instances to the debugger's hub uses. */
export interface InstancesKit {
  /** Connects an instance; it is closed after the test, since the hub of the file outlives it. */
  connect: (debuggerHub: DebuggerHub, options: InstanceOptions) => Promise<SdkInstance>;
  /** A service name no other test of the file uses, so what an earlier test left in the hub never reaches it. */
  newService: () => string;
  /** Creates a breakpoint on `src/a.ts` line 1 unless the body says otherwise, a second after the one before. */
  create: (debuggerHub: DebuggerHub, body: Record<string, unknown>) => Promise<string>;
}

/** The kit of one test file; call it at the top of the file. */
export const useInstances = (): InstancesKit => {
  const connected: SdkInstance[] = [];
  let serviceCount = 0;
  afterEach(async () => {
    await Promise.all(
      connected.splice(0).map(async (instance) => {
        await instance.close();
      }),
    );
  });
  return {
    connect: async (debuggerHub, options) => {
      const instance = await connectInstance(debuggerHub.url, options);
      connected.push(instance);
      return instance;
    },
    newService: () => `service-${String(++serviceCount)}`,
    create: async (debuggerHub, body) => {
      debuggerHub.advance(1000);
      const path = `/environments/${debuggerHub.environmentId}/breakpoints`;
      const reply = await debuggerHub.post("owner", path, { file: "src/a.ts", line: 1, ...body });
      return String(reply.body.id);
    },
  };
};
