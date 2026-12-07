// The hello example of docs/api/protocol.md, word for word below this comment: protocol.test.ts fails
// when the two differ, and `pnpm typecheck` compiles it through the package's own exports.

import { PROTOCOL_VERSION, type Hello } from "@micafox/protocol";

export const hello: Hello = {
  version: PROTOCOL_VERSION,
  type: "hello",
  instanceId: crypto.randomUUID(),
  service: "checkout",
  labels: { region: "eu" },
  hostname: "checkout-7d9f",
  pid: 1,
  sdk: { name: "@micafox/sdk", version: "0.1.0" },
  runtime: { name: "node", version: process.versions.node },
  modules: ["debugger"],
  commit: "3f9c2e1a7b6d4c0e9f8a1b2c3d4e5f6a7b8c9d0e",
};
