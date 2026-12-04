// The routes under /api/v1/debugger: docs/api/hub/debugger.md
import type { FeatureAccess, FeatureRoutes } from "@micafox/hub-core";

import { addBreakpointRoutes } from "./breakpoint-routes.js";
import { addStatusRoutes } from "./status-routes.js";
import { isDebuggerRuntime } from "../protocol.js";
import type { DebuggerRuntime } from "../protocol.js";

// The hub creates the protocol module before it registers the routes: a hub without it is built wrong
const runtimeOf = (access: FeatureAccess): DebuggerRuntime => {
  if (!isDebuggerRuntime(access.protocolApi)) {
    throw new TypeError("The debugger's routes need the debugger's protocol module, which the hub creates with them");
  }
  return access.protocolApi;
};

/** Every route of the debugger's public API. */
export const debuggerRoutes: FeatureRoutes = (app, access) => {
  const runtime = runtimeOf(access);
  addBreakpointRoutes(app, access, runtime);
  addStatusRoutes(app, access, runtime);
};
