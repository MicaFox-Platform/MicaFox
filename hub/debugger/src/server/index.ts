// The server entry ("."): docs/architecture/hub/overview.md#packages
import { defineFeature } from "@micafox/hub-core";
import type { Feature } from "@micafox/hub-core";

import { debuggerProtocol } from "./protocol.js";
import * as m0001 from "../migrations/0001-breakpoints-statuses-snapshots.js";
import { debuggerRoutes } from "./routes/index.js";

/** The hub's debugger: its routes, tables and SDK module; docs/architecture/hub/debugger.md. */
export const debuggerFeature: Feature = defineFeature({
  name: "debugger",
  server: debuggerRoutes,
  migrations: [m0001],
  protocol: debuggerProtocol,
});
