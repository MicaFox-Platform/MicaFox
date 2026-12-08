---
"@micafox/configs": minor
---

The ESLint preset no longer stops the lint run on `.mjs` and `.cjs` files, which now get no type-aware rules and no `no-undef`, and lints `.mts` and `.cts` files like `.ts`, with default exports allowed in `*.config.mts` and `*.config.cts`. The `#private` ban also covers `accessor #name`. `tsconfig/workspace-cjs.json` needs TypeScript 6.0, which the docs now say.
