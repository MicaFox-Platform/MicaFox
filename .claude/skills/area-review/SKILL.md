---
description: Review one area of the repo against its docs and rules and record on its card what to fix; /task fixes it.
argument-hint: <card link>
disable-model-invocation: true
model: opus
effort: xhigh
---

Card: $ARGUMENTS

Board: Trello https://trello.com/b/hzrnwdVz/micafox. Card format: `.claude/templates/card.md`.

This skill finds the problems of one area and records them on its card; it changes no file. `/task <card link>` then
fixes what it recorded, and its `reviewer` checks the fixes. A missed problem is the one mistake no check catches, so
finding runs here on Opus; a fix to a problem described down to the line is checked by its test, lint and the
reviewer.

Read a doc or a file over 300 lines by section: its headings with `grep -n` first, then Read with an offset and a
limit.

## 1. Pick

- Take the card if it is in **Planned** and its Technical context has a `Review:` line. A `Findings (in progress)`
  comment on it → resume: skip the passes it marks done.
- A card without a `Review:` line → stop and suggest `/task`. Anything else (In Progress, In Review, Done, Backlog) →
  stop and say why.
- The card's "Depends on" lists a card that is not in **Done** → stop and name it.

## 2. Read

`git switch staging && git pull --ff-only`; no branch, since nothing changes. Read the card and its comments, the
`## Layout` of each architecture doc the card names and then the sections the code sends you to, the ADRs whose file
names touch the area, and the rules of `docs/rules/` whose `paths` cover it.

## 3. Find

1. Run the `Review:` passes one at a time, `/code-review <level> <path>` each, at the level the card names and `high`
   where it names none. Never `max`: one `max` pass on about 1,000 lines ran 14 Opus agents and did not finish in
   two 5-hour windows. After each pass, write its verified findings into the card comment `Findings (in progress)`
   and mark the pass done, so a run the plan limit cuts off resumes from there.
2. Check the alignment yourself: the code against the `## Layout` of each doc, the docs against the code, names
   against the docs and `docs/rules/code-quality.md`, error handling, bounds on caches, queues and retries, tests that
   would still pass if the behavior broke, and the risks the card names.
3. Show each finding of your own, and each candidate the comment marks unverified, before you keep it: quote the
   lines, or run the smallest command that proves it (`pnpm test <file>`, `grep -n`). Drop what you cannot show.

## 4. Triage and record

Sort every finding into one list, then rewrite the comment as the final `Findings`:

- **Fix here** — size S, inside the area, no design change: `file:line`, the problem, the rule or doc it breaks, and
  for a bug the test that must fail before the fix.
- **Filed** — each larger finding as a Backlog card from `.claude/templates/card.md`, linked here; one that changes
  the design is a card for `/architect`.
- **Rules** — each kind of finding a lint rule or a check script could catch on every PR: a Backlog card for the rule
  or the script, linked here.
- **Dropped** — refuted or not worth a change, one line each, so nobody checks it again.
- **Ran** — each pass with its level, what you checked yourself, and what you could not finish.

## 5. Hand over

At most 6 lines: the count of each list, the cards filed, and the next step, `/task <card link>`, when **Fix here**
has items. With none, move the card to **Done**.
