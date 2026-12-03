---
"@micafox/configs": patch
---

The ESLint preset reports import cycles between TypeScript files, which `import-x/no-cycle` never followed, and resolves a workspace package through the `@micafox/source` condition to its sources instead of its `dist/`, so a build that rewrites `dist/` cannot fail a lint running beside it.
