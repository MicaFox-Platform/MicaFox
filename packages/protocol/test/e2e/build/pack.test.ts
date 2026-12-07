import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";

const execFileAsync = promisify(execFile);

const PACKAGE_DIR = path.resolve(import.meta.dirname, "../../..");

interface PackedFiles {
  files: Array<{ path: string }>;
}

// The file list `pnpm pack`, the packer that publishes, would put in the tarball, without writing one
const listPackedFiles = async (): Promise<string[]> => {
  const { stdout } = await execFileAsync("pnpm", ["pack", "--dry-run", "--json"], { cwd: PACKAGE_DIR });
  // pnpm's JSON output has this shape; nothing validates it at run time
  const packed = JSON.parse(stdout) as PackedFiles;
  return packed.files.map((file) => file.path);
};

// The files among `files` that name a source map in a `sourceMappingURL` comment
const findSourceMapReferences = async (files: string[]): Promise<string[]> => {
  const texts = await Promise.all(files.map((file) => readFile(path.join(PACKAGE_DIR, file), "utf8")));
  return files.filter((_file, index) => texts[index]?.includes("sourceMappingURL"));
};

describe("the packed @micafox/protocol", () => {
  it("ships the built code and declarations of both builds", async () => {
    const files = await listPackedFiles();

    expect(files).toEqual(
      expect.arrayContaining(["dist/esm/index.js", "dist/esm/index.d.ts", "dist/cjs/index.js", "dist/cjs/index.d.ts"]),
    );
  });

  it("ships no source map, whose sources the package does not ship", async () => {
    const files = await listPackedFiles();

    expect(files.filter((file) => file.endsWith(".map"))).toEqual([]);
  });

  it("names no source map in a shipped file", async () => {
    const files = await listPackedFiles();

    const referencing = await findSourceMapReferences(files.filter((file) => /\.(js|d\.ts)$/.test(file)));

    expect(referencing).toEqual([]);
  });
});
