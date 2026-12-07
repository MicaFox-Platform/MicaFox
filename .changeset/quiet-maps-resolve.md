---
"@micafox/protocol": patch
---

Fix types for TypeScript projects that resolve modules the `node10` way, such as CommonJS apps with default settings: the package now has a top-level `main` and `types`. The package no longer ships source maps that point at sources it does not include.
