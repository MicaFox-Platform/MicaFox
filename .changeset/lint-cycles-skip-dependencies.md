---
"@micafox/configs": patch
---

The ESLint preset's import cycle check parses TypeScript sources only: it still follows imports across workspace packages through their sources, but never parses the JavaScript of a dependency in `node_modules`, a minified file of which it printed whole into the lint output when the parser failed on it.
