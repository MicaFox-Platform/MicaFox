// The feature contract: docs/architecture/hub/features.md
export { defineExtension, defineFeature } from "./contract.js";
export type {
  Extension,
  ExtensionFeature,
  Feature,
  FeatureAccess,
  FeatureEvent,
  FeatureJob,
  FeatureRoutes,
  JobContext,
  OnlineInstanceView,
  ProtocolAccess,
  ProtocolDefinition,
  ProtocolEvent,
  ProtocolModule,
  RetentionContext,
  RetentionPolicy,
  SdkApi,
  SdkSession,
} from "./contract.js";
export { createGate } from "./gate.js";
export type { Gate } from "./gate.js";
export { createFeatureRegistry, FeatureRegistryError } from "./registry.js";
export type { FeatureRegistry, Registered } from "./registry.js";
export { createProtocols } from "./protocols.js";
export type { Protocols, ProtocolsOptions } from "./protocols.js";
export { addFeatureRoutes } from "./routes.js";
export type { FeatureRoutesOptions } from "./routes.js";
