#!/usr/bin/env bash
# The project's Claude Code status line: the step the agent last reported in this session as `[n/N] <step>`, the
# context its last request used against the model's window, and the 5-hour plan usage when Claude Code sends it.
# Claude Code runs it after each reply with the session's state as JSON on stdin. It reads only that and the end of
# the session's transcript, no git and no network, leaves out whatever it cannot read and always exits 0: a failing
# status line goes blank.
set -uo pipefail

# The tokens of the last request against the window: `used_percentage` is relative to the auto-compact window since
# Claude Code 2.1.336, not to the window itself
fields=$(jq -r '
  def size: if . >= 1000000 then "\(. / 100000 | floor / 10)M" else "\(. / 1000 | floor)k" end;
  .context_window as $window | .rate_limits.five_hour.used_percentage as $plan
  | [ (.transcript_path // "" | tostring),
      (if ($window.total_input_tokens | type) == "number" and ($window.context_window_size | type) == "number"
          and $window.total_input_tokens > 0 and $window.context_window_size > 0
        then "ctx \($window.total_input_tokens | size)/\($window.context_window_size | size) \($window.total_input_tokens * 100 / $window.context_window_size | floor)%"
        else "" end),
      (if ($plan | type) == "number" then "5h \($plan | round)%" else "" end) ]
  | join("\u001f")' 2>/dev/null)
IFS=$'\x1f' read -r transcript context plan <<<"$fields"

# The agent's last `[n/N] <step>` line, from the end of the transcript: a cut first line is skipped, and a step quoted
# in the agent's tool calls, in a tool result or by the user never counts. The greps only narrow what jq parses; jq
# reads every line they keep, since the agent's tool calls can quote steps after its last real one
step=""
if [[ -n ${transcript:-} && -f $transcript ]]; then
  step=$(tail -c 2097152 "$transcript" 2>/dev/null | grep -F '"type":"assistant"' | grep -E '\[[0-9]+/[0-9]+\] ' |
    jq -R -r '
      fromjson? | select(.type == "assistant") | .message.content[]? | select(.type == "text") | .text
      | split("\n")[] | select(test("^\\[[0-9]+/[0-9]+\\] "))
      | if length > 60 then .[0:59] + "…" else . end' 2>/dev/null | tail -n 1)
fi

line=""
for segment in "$step" "${context:-}" "${plan:-}"; do
  [[ -z $segment ]] && continue
  line+="${line:+ · }$segment"
done
[[ -n $line ]] && echo "$line"
exit 0
