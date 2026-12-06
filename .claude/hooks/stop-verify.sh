#!/usr/bin/env bash
# Stop: Claude may end a turn only when `pnpm verify:changed` is green: lint, format, typecheck and the tests of
# `pnpm test` that import a changed file (`format` alone for Markdown-only changes), and `pnpm test:tools` when the
# tooling changed. It misses the end-to-end tests that start `src/` in a child process; the full `pnpm verify`, as CI
# runs it, comes before the hand-over and in pre-push, so a turn does not pay for the bundling, the packs, the built
# output and coverage.
# Silent when green, when nothing changed against staging, or when the tree equals the last green full run.
set -uo pipefail

input=$(cat)
[[ $(jq -r '.stop_hook_active // false' <<<"$input") == true ]] && exit 0
root=$(git -C "$(jq -r '.cwd // "."' <<<"$input")" rev-parse --show-toplevel 2>/dev/null) || exit 0
cd "$root" || exit 0

base=$(git merge-base origin/staging HEAD 2>/dev/null) || exit 0
changed=$({
  git diff --name-only "$base"
  git ls-files --others --exclude-standard
} | sort -u)
[[ -z $changed ]] && exit 0

# The record `pnpm verify` keeps of the last green tree, shared with the pre-push hook
bash .github/scripts/verify-cache.sh check && exit 0

# None records the tree as green: only a full `pnpm verify` does, so a push still runs it
scripts=(format)
grep -qvE '\.md$' <<<"$changed" && scripts=(verify:changed)
grep -E '^(\.github/scripts|\.githooks|\.claude/scripts|tools/testkit)/' <<<"$changed" | grep -qvE '\.md$' &&
  scripts+=(test:tools)
for script in "${scripts[@]}"; do
  out=$(pnpm --silent "$script" 2>&1) && continue
  # The steps stop at the first failure, so the end of the output is the failing step's own report; the start holds
  # the warnings of the steps before it, some a whole minified file long
  {
    echo "pnpm $script is red, fix it before finishing; the end of its output:"
    tail -n 50 <<<"$out" | cut -c 1-400
  } >&2
  exit 2
done
exit 0
