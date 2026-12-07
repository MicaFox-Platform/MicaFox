---
description: Implement a tracker card end to end and open a PR to staging.
argument-hint: [card link]
disable-model-invocation: true
model: sonnet
effort: high
---

Card: $ARGUMENTS

Board: Trello https://trello.com/b/hzrnwdVz/micafox. Card format: `.claude/templates/card.md`.

Read, change and create repository files with Read, Edit and Write, not with the shell: Read loads the rules of
`docs/rules/` that cover a file, and Edit and Write run the format hook, which formats and lints each file at once.
The shell is for commands, `grep -n` and `git mv`.

## 1. Pick

- A link was given: take the card if it is in **Planned**, or in **In Progress** with your own
  `Started by Claude · branch <name>` comment and that branch exists locally (resume it).
- No link: take the top card of **Planned** without the Research label. None → stop.
- Anything else (someone else's In Progress, In Review, Done, Backlog) → stop and say why. Never move or edit those.
- The card's "Depends on" lists a card that is not in **Done** → stop and name it.
- The card has the Research label → stop and suggest `/architect <card link>`; research ends in a decision, not a PR.
- The card is not in the format of `.claude/templates/card.md` (a seed) → stop and suggest `/task-design <card link>`.
- A review card (its Technical context has a `Review:` line) without a final `Findings` comment → stop and suggest
  `/area-review <card link>`. With one, the work is its **Fix here** list: each item is an acceptance line, and a bug
  gets a test that fails without the fix.

## 2. Clarify

Read the card and its comments, then the files, doc sections and ADRs its Technical context names, and only those:
a doc or a file over 300 lines by section, its headings with `grep -n` first, then Read with an offset and a limit.
Ask the Explore agent a precise question for anything the card does not name, such as callers or where a concept
lives, instead of reading around. List what blocks a confident implementation: missing acceptance criteria, unclear
behavior or failure cases, conflicts with docs or ADRs.
Ask them (AskUserQuestion). Post the answers as one card comment `Clarifications` (question → answer) before coding.
An open design question → stop and suggest `/architect`.

## 3. Start

1. `git switch staging && git pull --ff-only`, then `pnpm verify:brief`. Red → stop and report; never build on red.
2. Create `<type>/<kebab-case>` from `staging`.
3. Move the card to **In Progress** and comment `Started by Claude · branch <name>`.

## 4. Plan

Every plan that adds, moves or removes a file names where each file goes, from the `## Layout` of the component's
architecture doc. A file that has no place there, or a folder it would push past 8 source files, means the plan
first updates the Layout (`docs/rules/code-quality.md#structure`); a new sub-component folder is part of the plan.

- **S** — ≤ 2 files, behavior is clear: go.
- **M** — several files, clear goal: a 3–6 line plan inline, then go.
- **L** — public API, protocol, new package or dependency, or ambiguity: write the plan, delegate to `critic` without
  a `model` override with the card link and the plan, and revise the plan for every blocker and major or say why
  not. Show the plan with the critic's points and wait for approval.

A card is **risky** when it has the Security label or changes `packages/sdk/src`, `packages/protocol/src`,
`hub/core/src/server/access` or `hub/core/src/server/db`: there a bug crashes the host app, breaks SDKs already
released or shows one organization's data to another, and a diff rarely shows it. An M plan on a risky card goes to
`critic` as for L; revise it for every blocker and major, then go without waiting.

A plan that outgrows the card's size, or changes a shared contract (the protocol, the hub-core feature contract, a
package's public exports) and builds on it in more than ~20 source files without tests → stop and suggest
`/task-design <card link>` to split it, the contract first: one long session costs more and its PR is harder to
review than two.

## 5. Implement with tests

Follow `docs/rules/`. Every acceptance line becomes at least one test. A change to what a public package ships
adds a changeset with `pnpm changeset` (`docs/development.md#releasing`); `pnpm changeset --empty` when its users
see no change.

Write within the limits `pnpm lint` enforces, so no round goes to fixing them: at most 8 source files per folder,
300 lines per file, 50 lines, 3 parameters, nesting depth 3 and complexity 10 per function; keys another system
spells in `snake_case` come from `Object.fromEntries` (`docs/rules/code-quality.md#naming`). Plan a split before a
file or folder reaches its limit, not after the lint fails.

While you work, check with `pnpm lint:changed`, `pnpm typecheck` and `pnpm test <test file paths>` only. The full
`pnpm verify:brief` runs in step 7, before the review and after its fixes, and never in between.

## 6. Blast radius

- **S, M** — run `.claude/scripts/impact.sh` yourself and act on its facts: a test for each changed behavior no
  existing test proves, `docs/api/` when a public export changed, `docs/architecture/` and the overviews above it
  when the design changed. Read only the importers it lists outside the diff, and note the risks to other packages,
  the protocol and the host app for the reviewer. A choice that meets the bar in `docs/rules/adr.md` → ask the
  user, as for L.
- **L** — delegate to `impact`. Write a test for every item under "Tests required" (gaps in 3+ files →
  delegate to `unit-tester` with the list). Update `docs/api/` when it says so. "ADR: needed" → ask the user whether the choice
  meets the bar in `docs/rules/adr.md`; if yes, stop and suggest `/architect`.

## 7. Verify and review

`pnpm verify:brief` must be green. Delegate to `reviewer` without a `model` override, at effort `xhigh` on a risky
card (step 4), with the base commit, the
changed files grouped by component with one line each on what changed, the risks, the card's acceptance lines and
the facts of step 6: the `impact` reply with its **Facts** for L, the `impact.sh` output for S and M. A reviewer
that stopped at its turn limit without a report gets a message (SendMessage) to reply now with what it found; never
start a second one. Fix every blocker and major with the checks of step 5, then re-run `pnpm verify:brief` once.

## 8. Hand over and ship

Hand over per the Workflow section of `AGENTS.md`, with the ship command and the question last. On the user's OK:

1. Run the ship command from the hand-over: commits, push, `gh pr create --base staging`.
2. Print the PR link, move the card to **In Review** and comment the PR link. Never touch the card again.

## Rework

The user asks for changes on an open PR: switch to its branch and pull it. The base is the last commit `/task`
pushed to it, which the last review saw; when others pushed or `staging` was merged into the PR since, take the
merge-base with `origin/staging` instead. Run steps 5–8 on the delta from the base: pass it to
`.claude/scripts/impact.sh`, or to `impact` for L, and give `reviewer` the base and the changes the user requested.
On OK run the ship command, which commits and pushes to the same branch. Do not move the card.
