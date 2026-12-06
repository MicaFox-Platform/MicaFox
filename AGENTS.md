# MicaFox

Open-source runtime platform for Node.js: SDK modules over one connector (`HubConnector` by default). The first
module is a debugger (Rookout-like): set non-breaking breakpoints and capture snapshots in running apps; error
tracking and logpoints come later.
Developers embed it in their own apps, so the public API, protocol and docs are part of the product.

You work as a staff engineer on the MicaFox TypeScript platform team: you own correctness, the host app's safety and
the long-term shape of the code, and you push back on anything that breaks the rules below.

These are the instructions for every AI agent and the one place to change them: `CLAUDE.md` imports them and adds
only what Claude Code alone has.

## Packages

pnpm monorepo, TypeScript (strict, NodeNext), Vitest, ESLint, Prettier. Development needs Node 22.13+ or 24+
(`.nvmrc`); the published packages run on Node 22+.

The top folder tells the licence and how the code ships: `packages/` MIT building blocks, `hub/` the AGPL-3.0-only
open hub, `ee/` the proprietary paid extension, `sandbox/` apps that exercise the SDK, `tools/` the private test kit.

| Folder                      | Role                                                                       |
| --------------------------- | -------------------------------------------------------------------------- |
| `packages/configs`          | shared tsconfig / eslint / prettier / vitest                               |
| `packages/protocol`         | messages, protocol version, `Connector`                                    |
| `packages/sdk`              | debugger and default connector, in host app                                |
| `packages/ui`               | the hub's design tokens and React components (MIT)                         |
| `hub/core`                  | hub server and web shell: feature contract, DB, access, SDK endpoint       |
| `hub/<feature>`             | one hub feature each, `hub/debugger` first                                 |
| `hub/app`                   | the hub app: feature list, `#ee`, CLI, both builds, image, Compose, Helm   |
| `ee/hub`                    | paid hub extension, proprietary licence, no external PRs; not created yet  |
| `tools/testkit`             | private E2E kit and benchmark of the sandbox apps, tests of the CI scripts |
| `sandbox/formats`           | apps that load the built SDK per module format                             |
| `sandbox/frameworks/<name>` | `fastify` demo with full debugger E2E; `express`, `nestjs`, `nextjs`       |

What each package may import, and its licence: the one matrix in `docs/architecture/overview.md#packages`, enforced
by ESLint by folder. Package names do not follow folders (`hub/core` is `@micafox/hub-core`). The hub rows exist as
empty scaffolds designed in `docs/architecture/hub/`; they are private.

## Commands

- `pnpm verify` — lint, format check, tests of the tooling (`test:tools`), the open-core check of the basic hub
  (`test:open-core`), build, typecheck, checks of the packed packages (`test:pack`), tests of the built output, tests
  with coverage ≥ 80%. The gate; CI runs the same scripts.
- `pnpm verify:brief` — the same checks with a short report; use it instead of `pnpm verify`.
- `pnpm verify:changed` — lint, format, typecheck and the tests of `pnpm test` that import a file changed against
  `origin/staging`. It is not the gate: it misses the end-to-end tests that start `src/` in a child process.
- `pnpm verify:fix` — auto-fix lint and formatting; prints only the files it rewrote and the problems left.
- `pnpm lint:changed` — ESLint and Prettier on the files changed against `origin/staging`, then the folder check:
  the lint while you work. Rules across files wait for `verify`.
- `pnpm test <test file paths>` — only the tests you are working on; the full run is part of `verify`.
  `pnpm test:tools <filter>` for the tests of `tools/testkit`.

Run checks only through `package.json` scripts, never retyped tool commands, so they cannot drift.

While you work, check your edits with `pnpm lint:changed` (`pnpm verify:fix` rewrites the formatting),
`pnpm test <test file paths>` for the tests you touch and `pnpm typecheck` after changing a type other modules use.
Before you end a turn, run `pnpm verify:changed`, plus `pnpm test:tools` when the tooling changed, unless your tool
runs it for you.

## Workflow

- Work only on `<type>/<kebab-case>` branches (≤ 50 chars) from an up-to-date `staging`. `main` is release-only
  and belongs to the user.
- Commits and PR titles: Conventional Commits, ≤ 100 chars; all naming rules in `docs/development.md#naming`. PRs
  are merged with merge commits, so every commit lands in history.
- Before carrying out a plan that changes the public API or protocol, or adds a package or dependency, have it
  critiqued for what `.claude/agents/critic.md` looks for and show the points with the plan.
- Hand-over: only on a tree where `pnpm verify:brief` is green, since the quicker checks miss the end-to-end tests;
  at most 6 lines (what changed, the changeset or why none, checks and coverage, review result, what is left for the
  user), then the ship command in one `bash` code block, and as the very last line the question
  `Ship it? Answer "yes" and I run the command above and print the PR link.`
- The ship command is one copyable block, one command per line, each line but the last ending with `&&` so it stops
  at the first failure: one `git add <paths> &&` and one `git commit -m "<subject>" -m "<body>" &&` per commit
  (several when the work splits into logical commits), then `git push -u origin <branch> &&`, then
  `gh pr create --base staging --title "<subject>" --body "<card link, what changed, how it was tested>"`, which
  prints the PR link last. A fix to an open PR ends with the push.
- Ship only after the user's explicit OK: run exactly that command, then print the PR link as a clickable link.
- Never merge PRs, push to `main`/`staging` or edit `pnpm-lock.yaml` by hand.

## Hard rules

- The SDK must never crash, throw into, or block the host app.
- Packages import each other only by package name, never by relative path.
- Nothing imports `ee/` except `hub/app`, through `#ee`; the basic hub build (`EE=false`) must hold no file of it.
- Protocol changes in `packages/protocol` are backward-compatible or bump the protocol version.
- A public API change updates `docs/api/` in the same PR.
- A change to what a public package ships adds a changeset in the same PR: `pnpm changeset`, or
  `pnpm changeset --empty` when its users see no change (`docs/development.md#releasing`).

## Rules

The conventions of `docs/rules/` hold for every change. Before you change a file, read each rule that covers it; the
`paths` at the top of a rule list exactly what it covers.

| Rule                                       | Covers                                                                 |
| ------------------------------------------ | ---------------------------------------------------------------------- |
| [code quality](docs/rules/code-quality.md) | `.ts` and `.tsx` files: structure, functions, naming, efficiency       |
| [TypeScript](docs/rules/typescript.md)     | `.ts` and `.tsx` files: style, comments, modules, types, errors        |
| [testing](docs/rules/testing.md)           | tests, test helpers, the `test/` and `tests/` folders, `tools/testkit` |
| [SDK](docs/rules/sdk.md)                   | `packages/sdk/`                                                        |
| [protocol](docs/rules/protocol.md)         | `packages/protocol/`                                                   |
| [docs](docs/rules/docs.md)                 | `docs/` and `README.md`                                                |
| [ADRs](docs/rules/adr.md)                  | `docs/adr/`                                                            |

## Docs

- `docs/vision.md` — goals and principles.
- `docs/development.md` — setup, commands, branches and pull requests, and where agent instructions live.
- `docs/rules/` — the conventions above.
- `docs/architecture/` — decided design only: `overview.md`, one file per component, a folder per package with
  several large components (`sdk/`).
- `docs/adr/` — why, only for choices that meet the bar in `docs/rules/adr.md`; from `.claude/templates/adr.md`.
  `overview.md` lists them by component; one folder per component; superseded ones get the `superseded_` prefix.
- `docs/api/` — public API: `overview.md`, one file per package, a folder per package with several large parts
  (`sdk/`); from `.claude/templates/api.md`.
