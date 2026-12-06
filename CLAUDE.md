@AGENTS.md

# Claude Code

## Skills

| Command                              | Does                                                                                   |
| ------------------------------------ | -------------------------------------------------------------------------------------- |
| `/architect <doc> [focus] \| <card>` | draft, decided doc or card → decided design in `docs/architecture/`, `docs/api/`, ADRs |
| `/task-design <topic or card link>`  | topic or rough card → discussion → one or more cards in Backlog                        |
| `/task [card link]`                  | card → branch, code, tests, blast radius, review → PR to `staging`                     |
| `/code-style <request>`              | change a rule in the shared lint/format configs and apply it                           |

## Subagents

A plan that `AGENTS.md` asks to have critiqued goes to the `critic` subagent; the skills above already do this at
their own steps.

## Hooks

Hooks format and lint every file you change with Edit or Write, block git commands that break the workflow and run
the end-of-turn check of `AGENTS.md` for you; fix what they report instead of arguing with it.

## Rules

`.claude/rules/` links each file of `docs/rules/`, so a rule loads when you read or change a file its `paths` match.
Edit a rule in `docs/rules/`, never through the link.

## Status line

The status line shows the last `[n/N] <step>` line you wrote, the context your last request used and the 5-hour plan
usage. In work of several steps, such as a skill, start every progress message with that line: `n` the current step,
`N` the steps of your plan, raised when the plan grows, and the step in a few words (`[4/9] writing the tests`), the
details on the lines below it.
