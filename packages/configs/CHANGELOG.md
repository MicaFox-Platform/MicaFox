# @micafox/configs

## 0.2.0

### Minor Changes

- [#149](https://github.com/MicaFox-Platform/MicaFox/pull/149) [`78cd0df`](https://github.com/MicaFox-Platform/MicaFox/commit/78cd0dfdc4c98f7e3a8b4298577728d7d257d340) Thanks [@artem-horovyi](https://github.com/artem-horovyi)! - The ESLint preset no longer stops the lint run on `.mjs` and `.cjs` files, which now get no type-aware rules and no `no-undef`, and lints `.mts` and `.cts` files like `.ts`, with default exports allowed in `*.config.mts` and `*.config.cts`. The `#private` ban also covers `accessor #name`. `tsconfig/workspace-cjs.json` needs TypeScript 6.0, which the docs now say.

- [#117](https://github.com/MicaFox-Platform/MicaFox/pull/117) [`abf3ff1`](https://github.com/MicaFox-Platform/MicaFox/commit/abf3ff14f515ae5f5b3661045875868854dab05c) Thanks [@artem-horovyi](https://github.com/artem-horovyi)! - Support React in `.tsx`: the ESLint preset lints `.tsx` with type information, the rules of hooks and PascalCase components; the Vitest preset runs `*.test.tsx`; the new `tsconfig/workspace-react.json` compiles JSX, and `@micafox/configs/css-modules` types `*.module.css` imports.

- [#124](https://github.com/MicaFox-Platform/MicaFox/pull/124) [`f018a07`](https://github.com/MicaFox-Platform/MicaFox/commit/f018a0726e1f0b586c0262ce8653e9d63bda692a) Thanks [@artem-horovyi](https://github.com/artem-horovyi)! - `createVitestConfig()` takes `conditions`: more export conditions, such as a build variant's, resolved after `sourceCondition` and before Vite's defaults.

### Patch Changes

- [#142](https://github.com/MicaFox-Platform/MicaFox/pull/142) [`ff82c53`](https://github.com/MicaFox-Platform/MicaFox/commit/ff82c53056e5d6c9a4ff9c326e85567602e39ab0) Thanks [@artem-horovyi](https://github.com/artem-horovyi)! - The ESLint preset reports import cycles between TypeScript files, which `import-x/no-cycle` never followed, and resolves a workspace package through the `@micafox/source` condition to its sources instead of its `dist/`, so a build that rewrites `dist/` cannot fail a lint running beside it.

- [#145](https://github.com/MicaFox-Platform/MicaFox/pull/145) [`b04dea5`](https://github.com/MicaFox-Platform/MicaFox/commit/b04dea51d3c903c59557da633e83b59c648e41ce) Thanks [@artem-horovyi](https://github.com/artem-horovyi)! - The ESLint preset's import cycle check parses TypeScript sources only: it still follows imports across workspace packages through their sources, but never parses the JavaScript of a dependency in `node_modules`, a minified file of which it printed whole into the lint output when the parser failed on it.

## 0.1.1

### Patch Changes

- [#107](https://github.com/MicaFox-Platform/MicaFox/pull/107) [`2e70335`](https://github.com/MicaFox-Platform/MicaFox/commit/2e703352a29144fe9bed95354247c005f79c0c60) Thanks [@artem-horovyi](https://github.com/artem-horovyi)! - No code changes: published through npm trusted publishing (OIDC)

## 0.1.0

### Minor Changes

- [#99](https://github.com/MicaFox-Platform/MicaFox/pull/99) [`661ddff`](https://github.com/MicaFox-Platform/MicaFox/commit/661ddffece4530c33f1d34a599cdec1ab72f449b) Thanks [@artem-horovyi](https://github.com/artem-horovyi)! - Initial release
