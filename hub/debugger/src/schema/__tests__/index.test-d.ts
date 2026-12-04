import type { BreakpointStatus } from "@micafox/protocol";
import { describe, expectTypeOf, it } from "vitest";

import type { KnownStatus } from "../index.js";

describe("KNOWN_STATUSES", () => {
  it("names exactly the statuses of the protocol", () => {
    expectTypeOf<KnownStatus>().toEqualTypeOf<BreakpointStatus["status"]>();
  });
});
