import { ESLint, type Linter } from "eslint";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import config from "../eslint/index.js";

// Fixtures of a project linted with the preset alone: import-x needs its package.json, and the project service its
// tsconfig.json to type each file
const FIXTURES: Record<string, string> = {
  "package.json": JSON.stringify({ name: "fixture", type: "module" }),
  "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, jsx: "react-jsx", noEmit: true } }),
  "floating.tsx": "export const load = async (): Promise<number> => 1;\n\nvoid load;\nPromise.resolve(1);\n",
  "counter.tsx": [
    'import { useState } from "react";',
    "",
    "export const Counter = ({ isShown }: { isShown: boolean }): null => {",
    "  if (isShown) {",
    "    useState(0);",
    "  }",
    "  return null;",
    "};",
    "",
  ].join("\n"),
  "names.tsx": "export const Button = (): null => null;\n\nexport const Limits = { max: 1 };\n",
  "fixtures.ts":
    "const useFakeHubs = (): number => 1;\n\nexport const hubs = useFakeHubs();\n\nexport const Button = (): null => null;\n",
  "button.test.tsx": 'import { it } from "vitest";\n\nit.skip("renders", () => {\n  void 0;\n});\n',
  "ring-a.ts": 'import { b } from "./ring-b.js";\n\nexport const a = (): number => b();\n',
  "ring-b.ts": 'import { a } from "./ring-a.js";\n\nexport const b = (): number => a();\n',
  // A workspace package that is not built: only its sources, through the source condition, close the cycle
  "cycle.ts": 'import { total } from "orders";\n\nexport const count = (): number => total();\n',
  "packages/orders/package.json": JSON.stringify({
    name: "orders",
    type: "module",
    exports: { ".": { "@micafox/source": "./src/index.ts", default: "./dist/index.js" } },
  }),
  "packages/orders/src/index.ts":
    'import { count } from "../../../cycle.js";\n\nexport const total = (): number => count();\n',
};

let dir: string;
let results: Map<string, Linter.LintMessage[]>;

const rulesIn = (file: string): Array<string | null> =>
  (results.get(file) ?? []).map((message) => message.ruleId).filter((ruleId) => ruleId !== null);

beforeAll(async () => {
  // The real path, as the resolver gives it: macOS reaches its temporary folder through a symlink
  dir = await realpath(await mkdtemp(path.join(os.tmpdir(), "micafox-eslint-")));
  await mkdir(path.join(dir, "packages", "orders", "src"), { recursive: true });
  await mkdir(path.join(dir, "node_modules"));
  await Promise.all(Object.entries(FIXTURES).map(([file, text]) => writeFile(path.join(dir, file), text)));
  // As pnpm links a workspace package
  await symlink(path.join(dir, "packages", "orders"), path.join(dir, "node_modules", "orders"));
  const eslint = new ESLint({ cwd: dir, overrideConfigFile: true, overrideConfig: config });
  const lintResults = await eslint.lintFiles(["*.ts", "*.tsx"]);
  results = new Map(lintResults.map((result) => [path.basename(result.filePath), result.messages]));
}, 90_000);

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("eslint preset", () => {
  it("lints a .tsx file with type information", () => {
    expect(rulesIn("floating.tsx")).toContain("@typescript-eslint/no-floating-promises");
  });

  it("reports a hook called conditionally in a .tsx file", () => {
    expect(rulesIn("counter.tsx")).toContain("react-hooks/rules-of-hooks");
  });

  it("accepts a PascalCase component but not a PascalCase data constant in a .tsx file", () => {
    const naming = (results.get("names.tsx") ?? []).filter(
      (message) => message.ruleId === "@typescript-eslint/naming-convention",
    );

    expect(naming.map((message) => message.line)).toEqual([3]);
  });

  it("applies neither the hooks rules nor PascalCase components to a .ts file", () => {
    expect(rulesIn("fixtures.ts")).toEqual(["@typescript-eslint/naming-convention"]);
  });

  it("applies the Vitest rules to a .test.tsx file", () => {
    expect(rulesIn("button.test.tsx")).toContain("vitest/no-disabled-tests");
  });

  it("reports an import cycle between two TypeScript files", () => {
    expect(rulesIn("ring-a.ts")).toContain("import-x/no-cycle");
  });

  it("resolves a workspace package to its sources, not to a dist/ that a build may be rewriting", () => {
    expect(rulesIn("cycle.ts")).toContain("import-x/no-cycle");
  });

  it("parses every fixture", () => {
    const fatal = [...results.values()].flat().filter((message) => message.fatal);

    expect(fatal).toEqual([]);
  });
});
