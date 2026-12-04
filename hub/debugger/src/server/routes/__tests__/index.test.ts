import type { FeatureAccess, HubApp } from "@micafox/hub-core";
import { describe, expect, it } from "vitest";

import { debuggerRoutes } from "../index.js";

// The routes check the module before they add anything, so no app is ever touched
const NO_APP: Partial<HubApp> = {};

const register = (protocolApi: unknown): void => {
  const access: Pick<FeatureAccess, "protocolApi"> = { protocolApi };
  void debuggerRoutes(NO_APP as HubApp, access as FeatureAccess);
};

describe("debuggerRoutes", () => {
  it("refuses to register without the debugger's protocol module", () => {
    expect(() => {
      register(undefined);
    }).toThrow(TypeError);
  });

  it("refuses an api that is not the debugger's", () => {
    expect(() => {
      register({ summarize: () => [] });
    }).toThrow("protocol module");
  });
});
