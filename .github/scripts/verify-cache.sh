#!/usr/bin/env bash
# Remembers the working tree of the last green `pnpm verify`, so the hooks that require a green verify (pre-push and
# the Claude Code Stop hook) do not run it again on the same tree. The key covers the Node version and the content of
# the working tree, tracked and untracked files alike: any edit or other Node version means a full run, while a commit
# of what was checked does not, since verify checks the working tree, not a commit.
#
#   begin  first step of `pnpm verify`: notes the key of the tree it is about to check
#   mark   last step, reached only when every step passed: records that key as green, unless the tree changed since
#   check  exits 0 when the current tree is the last green one
set -uo pipefail
cd "$(git rev-parse --show-toplevel)" || exit 1

cache=node_modules/.cache/micafox
pending=$cache/verify-pending
green=$cache/verify-green

# The tree git would commit from the working tree, in an index of its own, so the real one stays as it is and every
# file is hashed by its content: a copy of the real index would carry stat data that git may trust over a file changed
# within the same timestamp. HEAD seeds it, without stat data, so a tracked file that a .gitignore matches still
# counts. Hashing the whole repository takes about 0.15 s. A tree git cannot hash, such as one with an unreadable
# file, has no key: the function fails, so nothing is recorded as green and no check passes.
tree_key() {
  local index key
  index=$(mktemp -u) || return 1
  key=$(
    {
      node --version &&
        { GIT_INDEX_FILE=$index git read-tree HEAD 2>/dev/null || :; } &&
        GIT_INDEX_FILE=$index git add --all &&
        GIT_INDEX_FILE=$index git write-tree
    } | shasum -a 256
  )
  local status=$?
  rm -f "$index"
  ((status == 0)) || return 1
  echo "${key%% *}"
}

case ${1:-} in
begin)
  mkdir -p "$cache" && { tree_key >"$pending" || rm -f "$pending"; }
  ;;
mark)
  # A tree edited during the run was not the one checked: leave it to the next run
  if [[ -f $pending ]] && key=$(tree_key) && [[ $(cat "$pending") == "$key" ]]; then
    mv "$pending" "$green"
  else
    rm -f "$pending"
    echo "the tree changed during pnpm verify, or git cannot hash it: not recorded as green" >&2
  fi
  ;;
check)
  [[ -f $green ]] && key=$(tree_key) && [[ $(cat "$green") == "$key" ]]
  ;;
*)
  echo "usage: verify-cache.sh begin | mark | check" >&2
  exit 2
  ;;
esac
