# @micafox/configs API

## Installation

```sh
pnpm add -D @micafox/configs
```

`eslint`, `prettier`, `typescript` and `vitest` are optional peer dependencies: install what the presets you use
need. The ESLint plugins come bundled; `eslint-plugin-react-hooks` brings Babel, `hermes-parser` and `zod` with it,
also into projects without React.

| Preset                          | Needs                                              |
| ------------------------------- | -------------------------------------------------- |
| `tsconfig`                      | `typescript` >= 5.8, `@types/node`                 |
| `tsconfig/workspace-cjs.json`   | `typescript` >= 6.0, `@types/node`                 |
| `tsconfig/workspace-react.json` | `typescript` >= 5.8, `@types/node`, `@types/react` |
| `eslint`                        | `eslint` ^10, `typescript` >= 5.8                  |
| `prettier`                      | `prettier` ^3                                      |
| `vitest`                        | `vitest` ^4                                        |

## Exports

### `@micafox/configs/tsconfig/base.json`

```json
{ "extends": "@micafox/configs/tsconfig/base.json" }
```

Strict TypeScript for Node: `ES2024`, `NodeNext` modules, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`
and `verbatimModuleSyntax`.

### `@micafox/configs/tsconfig/workspace.json`

```json
{ "extends": "@micafox/configs/tsconfig/workspace.json" }
```

`base.json` plus a composite build of one monorepo package: compiles `src/` to `dist/` with declarations and source
maps. `*.test.ts`, `*.test.tsx` and `*.test-d.ts` are left out of the build and are not typechecked there; the root
`tsconfig.json` typechecks them, see [Usage](#usage). Paths are relative to the extending `tsconfig.json`.

### `@micafox/configs/tsconfig/workspace-cjs.json`

```json
{ "extends": "@micafox/configs/tsconfig/workspace-cjs.json" }
```

`workspace.json` for the CommonJS build of a package that also ships ES modules: compiles `src/` to `dist/cjs/`
as CommonJS, keeping its build info there. Top-level `await` and `import.meta` fail the build, since CommonJS cannot
express them. The ES module build overrides `outDir` and `tsBuildInfoFile` of `workspace.json` to `dist/esm/`.
tsc does not mark the output as CommonJS: the build writes `dist/cjs/package.json` with `{ "type": "commonjs" }`,
or Node loads it as ES modules in a `"type": "module"` package.

### `@micafox/configs/tsconfig/workspace-react.json`

```json
{ "extends": "@micafox/configs/tsconfig/workspace-react.json" }
```

`workspace.json` for a package with React components in `.tsx`: compiles JSX with the automatic runtime
(`"jsx": "react-jsx"`) and types CSS Module imports through [`@micafox/configs/css-modules`](#micafoxconfigscss-modules).
Install `@types/react` beside `@types/node`. The DOM types come from TypeScript's default `lib` for the target, as in
every preset.

### `@micafox/configs/css-modules`

```ts
declare module "*.module.css" {
  const classes: { readonly [className: string]: string };
  export default classes;
}
```

Types the default import of a `*.module.css` file as its class names. With `noUncheckedIndexedAccess` a class reads
as `string | undefined`. `workspace-react.json` loads it through `types`; a tsconfig that sets its own `types`, such
as a root one that typechecks the tests, lists it there:

```json
{ "compilerOptions": { "jsx": "react-jsx", "types": ["node", "@micafox/configs/css-modules"] } }
```

Do not combine it with `vite/client`, which declares the same module.

### `@micafox/configs/eslint`

```ts
declare const config: Linter.Config[];
export default config;
```

Flat config: `@eslint/js` recommended, typescript-eslint `strictTypeChecked` and `stylisticTypeChecked`, and the
Vitest recommended rules for `*.test.ts`, `*.test.tsx` and `*.test-d.ts`. It lints `*.ts`, `*.tsx`, `*.mts` and `*.cts`
files with type information and the same rules, and `*.mjs` and `*.cjs` files without type information or the rules
that need it, and without `no-undef`. `*.js`, `*.d.ts`, `*.d.mts`, `*.d.cts`, `dist/`, `coverage/` and
`node_modules/` are ignored. On top of those presets, the highlights:

- **Size and shape:** at most 300 lines per file and 50 per function, not counting blank lines and comments (tests
  exempt), nesting depth 3, cyclomatic complexity 10, 3 parameters.
- **Style:** arrow functions, named exports only (default exports allowed in `*.config.ts`, `*.config.mts` and
  `*.config.cts`), `===` except `== null`, `const`, no `enum`, `for...in`, `#private`, nested ternaries, `else`
  after `return` or reassigned parameters, `T[]` only for simple element types, object literals annotated rather than
  asserted, no TODO-style comments.
- **Imports:** sorted, no duplicates, no cycles, no relative imports into another package. An import of a package
  resolves through its `@micafox/source` export condition first, so a workspace package is read from its sources and
  the lint never depends on a `dist/` that a build may be rewriting. The cycle check parses TypeScript sources only:
  it follows workspace packages, never the JavaScript of a dependency in `node_modules`.
- **Naming:** `camelCase`; `UPPER_CASE` also for constants and static readonly properties; `PascalCase` for types
  and imports; a leading `_` only on parameters; no `I` prefix on interfaces; destructured names and quoted
  property names unchecked.
- **Types:** explicit return types on exports, `readonly` for private fields never reassigned, exhaustive `switch`
  on unions and `default` on others.
- **React, in `*.tsx` only:** the rules of hooks and exhaustive effect dependencies; a function-typed `const`, such as
  a component, may also be `PascalCase`. In `*.ts`, `use*` names stay free for other APIs.
- **Tests:** no skipped tests, no conditionals, a message on every `toThrow`, `describe` nested at most twice.

```js
import config from "@micafox/configs/eslint";

export default [
  ...config,
  { rules: { "max-lines-per-function": "off", "@typescript-eslint/max-params": ["error", { max: 4 }] } },
];
```

Type-aware rules find each file's `tsconfig.json` through the typescript-eslint project service. In a monorepo
whose root `tsconfig.json` owns files outside the package tsconfigs, such as tests and `vitest.config.ts`, set
`tsconfigRootDir` in the root ESLint config; otherwise editors that run ESLint from a package directory report those
files as not found:

```js
export default [...config, { languageOptions: { parserOptions: { tsconfigRootDir: import.meta.dirname } } }];
```

### `@micafox/configs/prettier`

```ts
declare const config: Config;
export default config;
```

Prettier options: 120 columns, double quotes, semicolons, trailing commas.

```js
export { default } from "@micafox/configs/prettier";
```

### `createVitestConfig()`

```ts
const createVitestConfig: (options?: VitestConfigOptions) => UserWorkspaceConfig;
```

Builds the Vitest project config: runs `**/*.test.ts` and `**/*.test.tsx`, keeps Vitest's default excludes and skips `dist/`.
`*.test-d.ts` files are not run; typecheck them with `tsc`.

**Parameters**

- `options` — [`VitestConfigOptions`](#vitestconfigoptions), optional.

**Returns** `UserWorkspaceConfig`, ready to export from `vitest.config.ts` or to pass to `mergeConfig()`.

**Errors** — none.

```ts
import { createVitestConfig } from "@micafox/configs/vitest";

export default createVitestConfig({ sourceCondition: "@acme/source" });
```

### `VitestConfigOptions`

```ts
interface VitestConfigOptions {
  sourceCondition?: string;
  conditions?: readonly string[];
}
```

- `sourceCondition` — `string`, optional. An export condition resolved before Vite's defaults in both the client and
  server environments, so tests import workspace packages from their sources without a build. Without it, or when
  it is empty, Vite's default conditions apply.
- `conditions` — `readonly string[]`, optional. More export conditions, such as a build variant's
  (`["acme-lite"]`), resolved after `sourceCondition` and before Vite's defaults in both environments. Without it, or
  when it is empty, only `sourceCondition` is added.

### `@micafox/configs/vitest` default export

```ts
declare const config: UserWorkspaceConfig;
export default config;
```

The result of `createVitestConfig()` without options.

```ts
export { default } from "@micafox/configs/vitest";
```

## Usage

A monorepo package `@acme/lib` exports its sources under a source condition next to its built entry. The condition
comes before `types` and `default`: conditions match in key order, so after `default` Vitest silently runs tests
against `dist/`, and after `types` tsc typechecks against the built declarations.

```json
{
  "exports": {
    ".": {
      "@acme/source": "./src/index.ts",
      "types": "./dist/index.d.ts",
      "default": "./dist/index.js"
    }
  }
}
```

Its `tsconfig.json` and `vitest.config.ts`, and the repo's root `tsconfig.json`, which typechecks the tests, type
tests and Vitest configs against the sources:

```json
{ "extends": "@micafox/configs/tsconfig/workspace.json" }
```

```json
{
  "extends": "@micafox/configs/tsconfig/base.json",
  "compilerOptions": { "noEmit": true, "customConditions": ["@acme/source"] },
  "include": ["packages/*/vitest.config.ts", "packages/*/src/**/*.test.ts", "packages/*/src/**/*.test-d.ts"]
}
```

```ts
import { createVitestConfig } from "@micafox/configs/vitest";
import { defineProject, mergeConfig } from "vitest/config";

export default mergeConfig(
  createVitestConfig({ sourceCondition: "@acme/source" }),
  defineProject({ test: { testTimeout: 10_000 } }),
);
```

ESLint and Prettier configs live in the repo root, as in the examples under [Exports](#exports).
