import js from "@eslint/js";
import vitest from "@vitest/eslint-plugin";
import { createNodeResolver, importX } from "eslint-plugin-import-x";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const NAMING = [
  { selector: "default", format: ["camelCase"] },
  { selector: "import", format: ["camelCase", "PascalCase"] },
  { selector: "variable", modifiers: ["const"], format: ["camelCase", "UPPER_CASE"] },
  { selector: "variable", modifiers: ["destructured"], format: null },
  { selector: "parameter", format: ["camelCase"], leadingUnderscore: "allow" },
  { selector: "classProperty", modifiers: ["static", "readonly"], format: ["camelCase", "UPPER_CASE"] },
  { selector: "typeLike", format: ["PascalCase"] },
  { selector: "interface", format: ["PascalCase"], custom: { regex: "^I[A-Z]", match: false } },
  // Wire names such as HTTP headers are quoted and keep the spelling their protocol gives them
  {
    selector: ["objectLiteralProperty", "typeProperty", "objectLiteralMethod", "typeMethod"],
    modifiers: ["requiresQuotes"],
    format: null,
  },
];

/** @type {import("eslint").Linter.Config[]} */
export default [
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  ...tseslint.configs.stylisticTypeChecked,

  {
    ignores: ["**/dist/**", "**/coverage/**", "**/node_modules/**", "**/.next/**", "**/*.d.{ts,mts,cts}", "**/*.js"],
  },

  {
    // The type-aware rules above apply to every file, so a file without type information would stop the lint. Plain
    // Node scripts also get no `no-undef`: the TypeScript files get their globals from their types
    files: ["**/*.mjs", "**/*.cjs"],
    ...tseslint.configs.disableTypeChecked,
    rules: { ...tseslint.configs.disableTypeChecked.rules, "no-undef": "off" },
  },

  {
    files: ["**/*.cjs"],
    languageOptions: { sourceType: "commonjs" },
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },

  {
    files: ["**/*.ts", "**/*.tsx", "**/*.mts", "**/*.cts"],
    languageOptions: {
      parserOptions: {
        projectService: true,
      },
    },
    plugins: {
      "import-x": importX,
    },
    settings: {
      // The files import-x parses, to follow imports for import-x/no-cycle: TypeScript sources, of this package and of
      // the workspace packages it imports, never the JavaScript of a dependency. That code cannot import back, and a
      // minified bundle can overflow the parser, which import-x then prints whole
      "import-x/extensions": [".ts", ".tsx", ".mts", ".cts"],
      "import-x/resolver-next": [
        createNodeResolver({
          // A workspace package resolves to its sources, as tsc's customConditions do, never to its dist/: a build
          // that rewrites dist/ while ESLint runs would fail the lint; a package without the condition falls through
          conditionNames: ["@micafox/source", "import", "require", "default"],
          // NodeNext imports use `.js`, `.mjs` and `.cjs` specifiers that point at TypeScript sources
          extensionAlias: { ".js": [".ts", ".tsx", ".js"], ".mjs": [".mts", ".mjs"], ".cjs": [".cts", ".cjs"] },
        }),
      ],
    },
    rules: {
      "import-x/no-cycle": "error",
      "import-x/no-relative-packages": "error",
      "import-x/no-duplicates": "error",
      "import-x/order": [
        "error",
        {
          groups: [
            ["builtin", "external", "internal"],
            ["parent", "sibling", "index"],
          ],

          "newlines-between": "always",

          alphabetize: {
            order: "asc",
            caseInsensitive: true,
          },
        },
      ],

      "import-x/no-default-export": "error",

      "no-warning-comments": ["error", { terms: ["todo", "fixme", "xxx", "hack"] }],
      // Arrow functions by default; a `function` expression stays allowed where `this` or a generator needs it
      "func-style": ["error", "expression"],
      "prefer-arrow-callback": "error",

      "max-lines": ["error", { max: 300, skipBlankLines: true, skipComments: true }],
      "max-lines-per-function": ["error", { max: 50, skipBlankLines: true, skipComments: true }],
      "max-depth": ["error", 3],
      complexity: ["error", 10],
      "@typescript-eslint/max-params": ["error", { max: 3 }],

      eqeqeq: ["error", "always", { null: "ignore" }],
      "no-else-return": ["error", { allowElseIf: false }],
      "no-nested-ternary": "error",
      "no-param-reassign": "error",
      "object-shorthand": "error",
      "prefer-const": "error",
      "prefer-template": "error",
      "no-restricted-syntax": [
        "error",
        {
          selector: "TSEnumDeclaration",
          message: "Use a union of string literals: enums are not erasable and do not survive JSON.",
        },
        {
          selector: "ForInStatement",
          message: "Use for...of over Object.keys() or Object.entries(): for...in walks the prototype chain.",
        },
        {
          selector: ":matches(PropertyDefinition, MethodDefinition, AccessorProperty) > PrivateIdentifier.key",
          message: "Use the TypeScript `private` modifier, not `#private`.",
        },
      ],

      "@typescript-eslint/array-type": ["error", { default: "array-simple" }],
      "@typescript-eslint/consistent-type-assertions": [
        "error",
        { assertionStyle: "as", objectLiteralTypeAssertions: "never" },
      ],
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "@typescript-eslint/prefer-readonly": "error",
      "@typescript-eslint/switch-exhaustiveness-check": ["error", { requireDefaultForNonUnion: true }],
      "@typescript-eslint/naming-convention": ["error", ...NAMING],
    },
  },

  {
    // React code lives in `.tsx`: `.ts` keeps `use*` free for other APIs, such as test fixtures
    files: ["**/*.tsx"],
    plugins: { "react-hooks": reactHooks },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "error",
      // A component is a function-typed const named in PascalCase; other consts keep their naming
      "@typescript-eslint/naming-convention": [
        "error",
        ...NAMING,
        {
          selector: "variable",
          modifiers: ["const"],
          types: ["function"],
          format: ["camelCase", "UPPER_CASE", "PascalCase"],
        },
      ],
    },
  },

  {
    // Tools such as Vitest load their config through a default export
    files: ["**/*.config.ts", "**/*.config.mts", "**/*.config.cts"],
    rules: {
      "import-x/no-default-export": "off",
    },
  },

  {
    files: ["**/*.test.ts", "**/*.test.tsx", "**/*.test-d.ts"],
    plugins: { vitest },
    // Lets `vitest/expect-expect` count `expectTypeOf()` and `assertType()` as assertions
    settings: { vitest: { typecheck: true } },
    rules: {
      ...vitest.configs.recommended.rules,
      "vitest/no-disabled-tests": "error",
      "vitest/no-conditional-in-test": "error",
      "vitest/require-to-throw-message": "error",
      "vitest/max-nested-describe": ["error", { max: 2 }],
      "max-lines": "off",
      "max-lines-per-function": "off",
    },
  },
];
