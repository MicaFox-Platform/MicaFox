#!/usr/bin/env bash
# `pnpm lint:changed`: `pnpm lint` and `pnpm format` on the files changed against staging only, committed or not,
# untracked included, so a check takes seconds while an agent works. The folder check runs over the whole tree, the
# action and licence checks when a workflow or a manifest changed. It prints the problems and one line per check.
# Rules across files, such as a type-aware rule in an unchanged file that uses a changed type, are left to
# `pnpm verify`, which stays the gate.
#
#   lint-changed.sh [<base>]   <base> defaults to the merge-base of HEAD and origin/staging
set -uo pipefail
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd) || exit 1
bin=$(cd "$here/../.." && pwd)/node_modules/.bin
cd "$(git rev-parse --show-toplevel)" || exit 1

base=${1:-$(git merge-base origin/staging HEAD)} || exit 2
git rev-parse --verify --quiet "$base^{commit}" >/dev/null || {
  echo "✗ unknown base commit: $base" >&2
  exit 2
}

# The files of the branch that still exist: a file deleted since the base has nothing left to check. A symbolic link,
# such as a rule of .claude/rules/, is skipped: Prettier refuses one given by name, and its target is checked when it
# changed
files=()
lintable=()
while IFS= read -r file; do
  [[ -f $file && ! -L $file ]] || continue
  files+=("$file")
  [[ $file =~ \.(ts|tsx|mts|cts|js|mjs|cjs)$ ]] && lintable+=("$file")
done < <({
  git diff --name-only "$base"
  git ls-files --others --exclude-standard
} | sort -u)

status=0
# With the cache of `pnpm lint`, so a file that passed and has not changed since is not linted again
if ((${#lintable[@]} > 0)); then
  "$bin/eslint" --cache --cache-location node_modules/.cache/eslint/ --cache-strategy content --no-warn-ignored \
    -- "${lintable[@]}" || status=1
fi
if ((${#files[@]} > 0)) && ! out=$("$bin/prettier" --list-different --ignore-unknown -- "${files[@]}" 2>&1); then
  echo "✗ prettier: these changed files are not formatted, pnpm verify:fix rewrites them"
  sed 's/^/  /' <<<"$out"
  status=1
fi
((status == 0)) && echo "✓ eslint and prettier, changed files: ${#files[@]}"

bash "$here/check-structure.sh" || status=1
# Guarded: bash 3.2, macOS's own, takes "${files[@]}" of an empty array for an unbound variable
if ((${#files[@]} > 0)) && printf '%s\n' "${files[@]}" | grep -qE '^\.github/(workflows|actions)/'; then
  bash "$here/check-actions.sh" || status=1
fi
if ((${#files[@]} > 0)) && printf '%s\n' "${files[@]}" | grep -qE '(^|/)package\.json$|^pnpm-lock\.yaml$'; then
  bash "$here/check-licences.sh" || status=1
fi
exit "$status"
