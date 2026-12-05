#!/usr/bin/env bash
# Token use of one Claude Code session and its subagents, to compare /task runs before and after a workflow change:
# API calls, input split into uncached, written to the prompt cache and read from it, output, and the largest context
# the session sent. It reads the transcripts Claude Code keeps, whose format is Claude Code's own and may change.
#
#   session-tokens.sh <session id | transcript .jsonl>
set -uo pipefail

if [[ $# != 1 ]]; then
  echo "usage: session-tokens.sh <session id | transcript .jsonl>" >&2
  exit 2
fi
transcript=$1
if [[ ! -f $transcript ]]; then
  projects=${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects
  transcript=$(compgen -G "$projects/*/$1.jsonl" | head -n 1)
  if [[ -z $transcript ]]; then
    echo "✗ no transcript of session $1 in $projects/" >&2
    exit 1
  fi
fi

# Claude Code stores an answer once per content block, each record with the usage of the whole request
usage() {
  jq -s -c '
    [.[] | select(.type == "assistant" and .message.usage != null) | {id: (.requestId // .message.id), usage: .message.usage}]
    | unique_by(.id) | map(.usage)
    | {calls: length, uncached: (map(.input_tokens // 0) | add // 0),
       written: (map(.cache_creation_input_tokens // 0) | add // 0), read: (map(.cache_read_input_tokens // 0) | add // 0),
       output: (map(.output_tokens // 0) | add // 0),
       peak: (map((.input_tokens // 0) + (.cache_creation_input_tokens // 0) + (.cache_read_input_tokens // 0)) | max // 0)}' "$@"
}

describe() {
  jq -r '"\(.calls) calls, input \(.uncached + .written + .read) (uncached \(.uncached), cache write \(.written), cache read \(.read)), output \(.output)"' <<<"$1"
}

session=$(usage "$transcript") || exit 1
echo "session: $(describe "$session"), peak context $(jq '.peak' <<<"$session")"

subagents=("${transcript%.jsonl}"/subagents/*.jsonl)
[[ -f ${subagents[0]} ]] || exit 0
agents=$(usage "${subagents[@]}") || exit 1
echo "subagents (${#subagents[@]}): $(describe "$agents")"
total=$(jq -n -c --argjson a "$session" --argjson b "$agents" \
  '{calls: ($a.calls + $b.calls), uncached: ($a.uncached + $b.uncached), written: ($a.written + $b.written),
    read: ($a.read + $b.read), output: ($a.output + $b.output)}')
echo "total: $(describe "$total")"
