#!/usr/bin/env bash
# `pnpm verify` and `pnpm verify:brief`: runs the scripts listed in the `verifyLanes` field of package.json.
#
#   verify.sh           a step prints a line when it starts, and its time and all of its output when it ends
#   verify.sh --brief   for AI agents: a green step prints one line (a coverage run adds its totals), a failing one
#                       only its first 40 and last 3 lines
#
# `verifyLanes` is a list of lanes, each a list of script names. The scripts of a lane run one after another and the
# lane stops at its first failure; lanes run at the same time, and the first lane to fail stops the others with
# everything they started. A step's output is kept apart and printed whole as soon as the step ends, so the run shows
# its progress and lanes do not interleave. Only a run where every step passed records its tree as green
# (verify-cache.sh), which the pre-push and Stop hooks read.
set -uo pipefail -f
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd) || exit 1
cd "$(git rev-parse --show-toplevel)" || exit 1

head_lines=40
tail_lines=3

brief=0
case ${1:-} in
'') ;;
--brief) brief=1 ;;
*)
  echo "usage: verify.sh [--brief]" >&2
  exit 2
  ;;
esac

fail() {
  echo "✗ $1" >&2
  exit 1
}

# Every step must be a script of package.json: anything else would be skipped, and a skipped step must not pass
shape='a list of lanes, each a non-empty list of script names'
jq -e '.verifyLanes | type == "array" and length > 0 and all(type == "array" and length > 0 and all(type == "string"))' \
  package.json >/dev/null || fail "verifyLanes in package.json is not $shape"
lanes=()
while IFS= read -r lane; do
  for step in $lane; do
    [[ $step =~ ^[a-z][a-z:-]*$ ]] && jq -e --arg step "$step" '.scripts[$step] | type == "string"' package.json >/dev/null ||
      fail "verifyLanes step \"$step\" is not a script of package.json"
  done
  lanes+=("$lane")
done < <(jq -r '.verifyLanes[] | join(" ")' package.json)

work=$(mktemp -d) || exit 1
pids=()

# Stops the lanes still running, each with the processes it started; a finished lane's id may belong to another
# process by now
stop_lanes() {
  local i
  for i in "${!pids[@]}"; do
    [[ -f $work/lane-$i.done ]] || kill -TERM -- "-${pids[$i]}" 2>/dev/null
  done
}
cleanup() {
  stop_lanes
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# Written whole, then renamed: the poll below must never read a half-written file
write_atomically() {
  echo "$2" >"$1.tmp" && mv "$1.tmp" "$1"
}

# One lane: its steps in order, each step's output, time and exit code kept in $work, stops at the first failure
run_lane() {
  local index=$1 step code start
  shift
  for step in "$@"; do
    start=$SECONDS
    pnpm --silent "$step" >"$work/$step.out" 2>&1 </dev/null
    code=$?
    write_atomically "$work/$step.seconds" $((SECONDS - start))
    write_atomically "$work/$step.code" "$code"
    ((code == 0)) || break
  done
  write_atomically "$work/lane-$index.done" "$code"
}

print_output() {
  local step=$1 lines total
  lines=$(grep -vE '^[[:space:]]*$' "$work/$step.out")
  total=$(grep -c . <<<"$lines")
  if ((total == 0)); then
    return
  elif ((!brief || total <= head_lines + tail_lines)); then
    echo "$lines"
  else
    head -n "$head_lines" <<<"$lines"
    echo "… $((total - head_lines - tail_lines)) more lines; run pnpm $step for all of them"
    tail -n "$tail_lines" <<<"$lines"
  fi
}

# The report of a step that ended; only the full one shows its time
report() {
  local step=$1 out took=''
  ((brief)) || took=" ($(<"$work/$step.seconds") s)"
  if [[ $(<"$work/$step.code") != 0 ]]; then
    echo "✗ $step$took"
    print_output "$step"
  elif ((!brief)); then
    echo "✓ $step$took"
    print_output "$step"
  elif [[ $step == test:coverage ]]; then
    out=$(<"$work/$step.out")
    echo "✓ $step: $(grep -E '^ +Tests ' <<<"$out" | xargs)"
    grep -E '^(Statements|Branches|Functions|Lines) +:' <<<"$out" | sed 's/^/  /'
  else
    echo "✓ $step"
  fi
}

# Steps already shown as started or ended, each name between spaces
announced=' '
reported=' '

# Shows every step that started or ended since the last call, in step order within a call
show_progress() {
  local lane step
  for lane in "${lanes[@]}"; do
    for step in $lane; do
      [[ $reported == *" $step "* ]] && continue
      if ((!brief)) && [[ $announced != *" $step "* && -f $work/$step.out ]]; then
        echo "▶ $step"
        announced+="$step "
      fi
      [[ -f $work/$step.code ]] || continue
      report "$step"
      reported+="$step "
    done
  done
}

bash "$here/verify-cache.sh" begin
started=$SECONDS

# Job control puts each lane in its own process group, so a failed run can stop a lane with everything it started
set -m
for i in "${!lanes[@]}"; do
  read -r -a lane_steps <<<"${lanes[$i]}"
  run_lane "$i" "${lane_steps[@]}" &
  pids+=("$!")
done
set +m

# Wait for every lane, or for the first failure
failed=0
while :; do
  show_progress
  finished=0
  for i in "${!lanes[@]}"; do
    [[ -f $work/lane-$i.done ]] || continue
    finished=$((finished + 1))
    [[ $(<"$work/lane-$i.done") == 0 ]] || failed=1
  done
  ((failed || finished == ${#lanes[@]})) && break
  sleep 0.2
done
((failed)) && stop_lanes
wait 2>/dev/null

# What ended between the last poll and the stop, then the steps that never ended
show_progress

for lane in "${lanes[@]}"; do
  for step in $lane; do
    [[ $reported == *" $step "* ]] || echo "– $step (stopped)"
  done
done

((failed)) && exit 1
bash "$here/verify-cache.sh" mark
echo "✓ verify: $((SECONDS - started)) s"
