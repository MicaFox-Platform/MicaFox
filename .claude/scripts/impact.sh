#!/usr/bin/env bash
# Deterministic blast-radius facts of the branch for /task and the `impact` agent: what changed against staging and
# what depends on it.
set -uo pipefail
# Byte order: every machine sorts the lists the same way
export LC_ALL=C
cd "$(git rev-parse --show-toplevel)" || exit 1

# Optional base: the commit the last review saw, so a rework is assessed on its own delta
base=${1:-$(git merge-base origin/staging HEAD)}
git rev-parse --verify --quiet "$base^{commit}" >/dev/null || {
  echo "unknown base commit: $base" >&2
  exit 1
}
changed=$({
  git diff --name-only "$base"
  git ls-files --others --exclude-standard
} | sort -u)
sources=$(grep -E '^(packages|hub|ee|tools)/[^/]+/src/.*\.tsx?$' <<<"$changed" | grep -vE '/__tests__/|\.(test|test-d|d)\.tsx?$')

section() {
  echo "$1:"
  if [[ -n $2 ]]; then sed 's/^/  /' <<<"$2"; else echo "  none"; fi
}

json_field_changed() {
  [[ $(git show "$base:$1" 2>/dev/null | jq -S ".$2") != $(jq -S ".$2" "$1") ]]
}

sensitive=$(
  grep -E '^packages/[^/]+/src/index\.ts$' <<<"$changed" | sed 's/^/public API: /'
  grep -qE '^packages/protocol/' <<<"$changed" && echo "protocol: packages/protocol"
  grep -qE '^packages/sdk/src/connector/' <<<"$changed" && echo "transport: packages/sdk/src/connector"
  for manifest in $(grep -E '^(packages|hub|ee|tools)/[^/]+/package\.json$' <<<"$changed"); do
    if ! git cat-file -e "$base:$manifest" 2>/dev/null; then
      echo "new package: $manifest"
      continue
    fi
    json_field_changed "$manifest" exports && echo "public API: $manifest exports"
    json_field_changed "$manifest" dependencies && echo "dependencies: $manifest"
    json_field_changed "$manifest" peerDependencies && echo "peer dependencies: $manifest"
  done
)

# The blast radius the diff does not show: files outside it that import a changed source file by a relative path,
# resolved against the importing file's folder. Tests and their helpers are counted, other files listed up to
# $max_importers; an import by package name shows under the affected packages instead
max_importers=10
importers=$(
  [[ -n $sources ]] && git ls-files -co --exclude-standard -- '*.ts' '*.tsx' | tr '\n' '\0' |
    xargs -0 grep -HoE "(from|import)[[:space:]]*\(?[[:space:]]*['\"]\.{1,2}/[^'\"]+['\"]" 2>/dev/null |
    SOURCES=$sources CHANGED=$changed awk '
      BEGIN {
        n = split(ENVIRON["SOURCES"], list, "\n")
        for (i = 1; i <= n; i++) { key = list[i]; sub(/\.tsx?$/, "", key); source[key] = list[i] }
        n = split(ENVIRON["CHANGED"], list, "\n")
        for (i = 1; i <= n; i++) changed[list[i]] = 1
      }
      # A path without its ./ and ../ steps
      function normalize(path,   n, parts, kept, i, k, out) {
        n = split(path, parts, "/")
        k = 0
        for (i = 1; i <= n; i++) {
          if (parts[i] == "." || parts[i] == "") continue
          if (parts[i] == "..") { if (k > 0) k--; continue }
          kept[++k] = parts[i]
        }
        out = kept[1]
        for (i = 2; i <= k; i++) out = out "/" kept[i]
        return out
      }
      {
        file = $0; sub(/:.*/, "", file)
        if (file in changed) next
        spec = substr($0, length(file) + 2)
        sub(/^[^"\047]*["\047]/, "", spec); sub(/["\047]$/, "", spec); sub(/\.js$/, "", spec)
        dir = file; if (!sub(/\/[^\/]*$/, "", dir)) dir = "."
        target = normalize(dir "/" spec)
        if (!(target in source)) next
        kind = (file ~ /(^|\/)(__tests__|test|tests)\// || file ~ /\.test(-d)?\.tsx?$/) ? "test" : "file"
        print source[target] "\t" kind "\t" file
      }' | sort -u |
    awk -F '\t' -v max="$max_importers" '
      function flush(   i) {
        if (current == "") return
        print current " ← " files " files, " tests " tests"
        for (i = 1; i <= files && i <= max; i++) print "  " listed[i]
        if (files > max) print "  … and " files - max " more"
      }
      $1 != current { flush(); current = $1; files = 0; tests = 0; split("", listed) }
      $2 == "test" { tests++; next }
      { listed[++files] = $3 }
      END { flush() }'
)

# Tests live in the module folder's __tests__/: foo.ts or foo.tsx → foo.test.ts(x), foo.test-d.ts or
# foo-<behavior>.test.ts(x);
# index.ts may also be tested under its folder's name (hub-connector/index.ts → hub-connector-*.test.ts)
has_test() {
  local pattern
  for pattern in "$2.test.ts" "$2.test.tsx" "$2.test-d.ts" "$2-*.test.ts" "$2-*.test.tsx"; do
    compgen -G "$1/__tests__/$pattern" >/dev/null && return 0
  done
  return 1
}
untested=$(for file in $sources; do
  dir=$(dirname "$file")
  name=$(basename "${file%.tsx}" .ts)
  has_test "$dir" "$name" && continue
  [[ $name == index ]] && has_test "$dir" "$(basename "$dir")" && continue
  echo "$file"
done)

if [[ -n ${1:-} ]]; then origin="given"; else origin="merge-base with origin/staging"; fi
echo "base: $(git rev-parse --short "$base") ($origin)"
section "changed files" "$changed"
section "affected packages (changed and their dependents)" \
  "$(pnpm --silent ls -r --depth -1 --filter "...[$base]" --json 2>/dev/null | jq -r '.[].name')"
section "sensitive areas" "$sensitive"
section "changed source files imported from outside the diff (by relative path; tests counted, files listed up to $max_importers)" "$importers"
section "changed source files with no test named after them (may be tested through another module)" "$untested"
section "docs changed" "$(grep -E '^docs/' <<<"$changed")"
