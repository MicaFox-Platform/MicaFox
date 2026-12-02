import { extension } from "#ee";
import type { Extension, Feature } from "@micafox/hub-core";
import { debuggerFeature } from "@micafox/hub-debugger";

/** The server features in the order of their migrations. */
export const FEATURES: readonly Feature[] = [debuggerFeature];

/** The paid features of `ee/`: empty in the basic hub, whose build holds no file of it. */
export const EXTENSION: Extension = extension;
