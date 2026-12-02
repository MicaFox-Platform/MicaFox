// The routes under /api/v1/debugger: docs/api/hub/debugger.md
import type { FeatureRoutes } from "@micafox/hub-core";

import { addBreakpointRoutes } from "./breakpoint-routes.js";

/** Every route of the debugger's public API. */
export const debuggerRoutes: FeatureRoutes = (app, access) => {
  addBreakpointRoutes(app, access);
};
