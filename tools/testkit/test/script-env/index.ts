// What a script run by a test needs from the developer's environment: its tools, a home and a temp folder.
// Everything else stays out, so a test gives the same result on any machine and on CI: a shell's Corepack, git,
// pnpm or CI settings would otherwise change what the script prints or does.
const PASSED = [
  "PATH",
  "HOME",
  "TMPDIR",
  "USER",
  "LANG",
  "LC_ALL",
  "PNPM_HOME",
  "COREPACK_HOME",
  "XDG_CACHE_HOME",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
];

const FORCED: ReadonlyArray<readonly [string, string]> = [
  // Corepack's pnpm would add a packageManager field to a fixture project, and say so on the script's output
  ["COREPACK_ENABLE_AUTO_PIN", "0"],
  ["COREPACK_ENABLE_DOWNLOAD_PROMPT", "0"],
  // The developer's git config may sign commits, lack an identity or set hooks: a fixture repository has none
  ["GIT_CONFIG_GLOBAL", "/dev/null"],
  ["GIT_CONFIG_NOSYSTEM", "1"],
];

/** The environment of a script a test runs: the few variables it needs from the machine, and nothing else. */
export const cleanEnv = (): NodeJS.ProcessEnv => ({
  ...Object.fromEntries(PASSED.flatMap((name) => (process.env[name] === undefined ? [] : [[name, process.env[name]]]))),
  ...Object.fromEntries(FORCED),
});
