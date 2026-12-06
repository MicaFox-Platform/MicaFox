# Development

How to build, test and change MicaFox. To use MicaFox in an app, read the [README](../README.md) instead.

Before you change anything, read the [architecture overview](architecture/overview.md): what the parts are, how a
debugging session flows through them, and which [decisions](adr/overview.md) are already made.

## Repository

A pnpm monorepo in TypeScript (strict, NodeNext) with Vitest, ESLint and Prettier. The top folder tells a package's
licence and how it ships: `packages/` holds the MIT building blocks (`configs`, `protocol`, `sdk`, `ui`), `hub/` the
AGPL-3.0-only open hub (`core`, one folder per feature, `app`), `ee/` the proprietary paid extension, `sandbox/` the
apps that exercise the SDK (`formats`, `frameworks/<name>`) and `tools/testkit` the private kit of their end-to-end
tests. What each package may import: [the dependency matrix](architecture/overview.md#packages), which ESLint
enforces. Packages import each other by package name, never by relative path, and names do not follow folders:
`hub/core` is `@micafox/hub-core`, `sandbox/formats` is `@micafox/example-formats`.

A package exports its `src/index.ts` under the `@micafox/source` condition, which `pnpm dev`, tests and
typecheck resolve: packages read each other's sources directly, so development needs no build step.
`tools/testkit` is never built: it exports its sources only.

### The hub

The hub packages are designed in [architecture/hub](architecture/hub/overview.md); `packages/ui`, `hub/core`,
`hub/debugger` and `hub/app` exist as empty packages that the hub's tasks fill, and `ee/hub` comes with them. They
are private and ES modules only; `ui` is MIT, `ee/` has its own licence and takes no outside pull requests, and the rest is
AGPL-3.0-only, where an outside pull request needs a signed CLA. Nothing imports `ee/` except `hub/app` through
`#ee`; until `ee/hub` exists, `#ee` and `#ee/web` resolve to the basic hub's stubs in both builds.

- ESLint holds the dependency rule by folder: each package imports only what its row of
  [the matrix](architecture/overview.md#packages) allows, a feature never imports another feature, `./web` and
  `./schema` import no server code and no Node built-in, and nothing imports the hub app but `tools/testkit`,
  through `@micafox/hub/cli` ([ADR 0038](adr/packages/0038-let-the-test-kit-start-the-built-hub.md)).
- `pnpm lint` runs `.github/scripts/check-licences.sh`: every package declares the licence of its folder (MIT in
  `packages/`, AGPL-3.0-only in `hub/`, its own terms in `ee/`), and the third-party dependencies of `hub/` and `ee/`
  take only permissive licences, LGPL and MPL-2.0, never GPL, AGPL, SSPL or an unknown one, and those of `ui` only
  permissive ones
  ([ADR 0022](adr/packages/0022-split-the-hub-into-packages-by-role.md),
  [ADR 0039](adr/packages/0039-group-the-workspace-by-licence-and-delivery.md)).

- `pnpm dev` runs the hub on PGlite in `.micafox/dev-db/`, with no Docker: the web app with hot reload and the
  server in watch mode. Set `MICAFOX_DATABASE_URL` to use a Postgres you run, such as the one of
  `hub/app/deploy/compose.yaml`.
- `pnpm verify` runs the hub's tests on PGlite and checks that the basic hub build (`EE=false`) holds no file from
  `ee/`; CI also runs the database tests on Postgres 15 and 18.
- `pnpm test:db` runs the database tests, the project key tests and the job tests alone; with `MICAFOX_TEST_DATABASE_URL` set to the URL of a Postgres
  superuser it runs them on that server, in a database and a role of their own per test file, with the tests that need
  several connections.
- `pnpm test:e2e` runs the browser tests with Playwright against both builds; like `pnpm test:docker` it is not part
  of `pnpm verify`.
- A change under `hub/`, `packages/ui/` or `ee/` takes a changeset for `@micafox/hub`, or
  `pnpm changeset --empty` when hub users see no change; changes to tests do not. Changesets versions `@micafox/hub`
  alone among the private packages: `.changeset/config.json` ignores the others.

## Setup

Development requires Node.js 22.13 or later in 22.x, or 24 or later (`.nvmrc` picks 24), and pnpm 10; the published
packages support Node.js ≥ 22. ESLint 10 does not support the odd releases in between, and Node 23 prints
experimental warnings into every test run. On Windows, turn on Developer Mode and run
`git config --global core.symlinks true` before you clone: `.claude/rules/` holds links to `docs/rules/`, which
otherwise check out as plain text files.

```sh
git clone https://github.com/MicaFox-Platform/MicaFox.git
cd MicaFox
pnpm install   # install and link workspace packages, turn on the git hooks
pnpm verify    # everything must pass on a fresh clone
```

`pnpm install` also turns on the git hooks that check your work before it leaves the machine: see
[Checks](#checks).

## Commands

```text
pnpm dev          → every package and the demo app in watch mode (tsx --watch)
pnpm build        → build every package to dist/ (ES modules in dist/esm, CommonJS in dist/cjs), dependencies first
pnpm typecheck    → typecheck every package, then the root files and tests
pnpm test         → one Vitest run over all packages; pnpm test <paths> runs only those test files
pnpm test:changed → the tests of pnpm test that import a file changed against origin/staging, committed or not;
                    all of them when a package.json or a Vitest config changed
pnpm test:tools   → the tests of the tooling, every test of tools/testkit but the Docker ones: the scripts of
                    .github/scripts and .claude/scripts, the benchmark's pure part, the environment of the
                    end-to-end processes;
                    pnpm test:tools <filter> runs only matching files
pnpm lint         → one ESLint run over the repo, then the folder, action and licence checks; ESLint keeps a cache in
                    node_modules/.cache/eslint/, so a second run lints only the files that changed
pnpm lint:changed → ESLint and Prettier on the files changed against origin/staging only, committed or not and
                    untracked, then the folder check, and the action or licence check when a workflow or a manifest
                    changed: a check in seconds while you work; rules across files wait for pnpm verify
pnpm format       → one Prettier check over the repo
pnpm test:open-core → build the basic hub (EE=false) and fail on any module of ee/ in its bundle
pnpm test:build   → tests of the built output: packages loaded with import and require(), sandbox/formats
                    and sandbox/frameworks/*; run pnpm build first
pnpm test:pack    → pack each package under packages/ as npm would receive it and check the tarball: no src/ or
                    tests, README.md and LICENSE, exports and workspace ranges, publint and Are the Types Wrong;
                    run pnpm build first
pnpm verify       → two lanes at the same time: lint → format → test:tools, and test:open-core → build → typecheck →
                    test:pack → test:build → test:coverage (≥ 80%); the first failure stops both; a green run is
                    recorded for its tree, see On your machine
pnpm verify:brief → the same steps, one line per green step and the start and end of a failure (for AI agents)
pnpm verify:changed → lint, format, typecheck and pnpm test:changed, one after another: a quick check of a change
                    that records nothing; the Claude Code Stop hook runs it, see AI agents
pnpm verify:fix   → auto-fix lint and formatting; prints only the files Prettier rewrote and the problems left
pnpm docker:up    → optional, needs Docker: build an image per example app and start them with the fake hub
pnpm docker:down  → stop and remove them
pnpm test:docker  → optional, needs Docker: the container tests of every example app; NODE_IMAGE picks the base image
pnpm bench        → optional, needs Docker: the SDK's overhead in the Fastify example, printed as Markdown
```

One package: `pnpm --filter @micafox/sdk test`, `pnpm --filter @micafox/example-fastify start`; to run an example by
hand with the fake hub, or in Docker containers, see [the examples](../sandbox/README.md#docker). Docker is optional:
`pnpm verify` does not use it. CI runs the same scripts on every pull request, and `pnpm test:docker` in a job of its
own: see [Checks](#checks).

`pnpm test:docker` builds the images, starts its own stack (project `micafox-docker-test`, on the ports of
`pnpm docker:up`, so stop that first) with a read-only root filesystem, a writable `/tmp` and 256 MB per container, and
checks each app: its breakpoint, a snapshot at the right line, HTTP, no SDK error, and `docker stop`. It removes the
stack afterwards, also after a failure. `NODE_IMAGE=node:22-alpine pnpm test:docker` runs it on another base image.

## Testing

- Unit tests live in the `__tests__/` folder of the folder that holds their module, so folders list only code.
  Tests that are not about one module (doc examples, lint boundaries, end-to-end) live in the package's `test/`, such
  as `packages/<name>/test/` or `hub/<name>/test/`, or in `sandbox/<name>/tests/` and
  `sandbox/frameworks/<name>/tests/` for the whole system; the configs package keeps all
  its tests there, and `tools/testkit/test/` the checks of the examples' `.env.example` files and Docker setup and
  of the scripts of `.github/scripts/` and `.claude/scripts/`. Those test the tooling, not the product:
  `pnpm test:tools` runs them, as a step of `pnpm verify` and of CI, never `pnpm test`.
  Coverage of `packages/*/src`, `hub/*/src` and `ee/*/src` must stay ≥ 80% in lines, branches and functions; a line
  no meaningful test can reach is excluded in `vitest.config.ts` with the reason, never covered by a hollow test.
- Test behavior through the public surface. Mock only at the boundaries: the WebSocket, time and `node:inspector`.
- SDK code also tests its failure paths: it must prove it does not throw into or block the host app.
- Public types whose shape is the contract get type tests in `*.test-d.ts` with `expectTypeOf` and `assertType`.
  Vitest does not run them; `pnpm typecheck` compiles them and fails on a broken assertion.
- End-to-end tests run a component in a real Node process. A package keeps its own in
  `packages/<name>/test/e2e/<component>/`: a small fixture app started as a child process, and one test file per
  behavior of the component. Tests of the whole system, through the public API only, live in `sandbox/<name>/tests/`
  or `sandbox/frameworks/<name>/tests/` and start the example's app and the fake hub of
  [`tools/testkit`](../tools/testkit/README.md) as child processes.
  Those that need the built packages, as in `sandbox/formats` and `sandbox/frameworks/*`, run in
  `pnpm test:build`.

Full rules: [testing](rules/testing.md).

## Code quality

MicaFox runs inside other people's apps and is read by the developers who embed it, so the code is held to three
public guides. The rules distilled from them, with the parts that apply to an embedded Node.js library:

| Guide                                                                                                  | Rules                                                                    |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| [Google TypeScript Style Guide](https://google.github.io/styleguide/tsguide.html)                      | [TypeScript](rules/typescript.md), [code quality](rules/code-quality.md) |
| [Node.js Best Practices](https://github.com/goldbergyoni/nodebestpractices)                            | [code quality](rules/code-quality.md), [SDK](rules/sdk.md)               |
| [JavaScript Testing Best Practices](https://github.com/goldbergyoni/javascript-testing-best-practices) | [testing](rules/testing.md)                                              |

- **Structure.** Folders by component, each entered through its `index.ts`; at most 8 source files per folder,
  grouped into sub-component folders by concept; no empty folders. One concept per module, decisions kept apart
  from I/O. Functions by default; a class only for state with a lifecycle.
- **Naming.** Google's identifier rules: acronyms as words (`instanceId`), no `I` prefix, no `_` prefix except on
  an unused parameter, units in names (`timeoutMs`).
- **Efficiency.** Know the complexity of what you write; every cache, queue and buffer is bounded; the hot path is
  O(1) or O(n).
- **Where MicaFox differs from Google.** Arrow functions instead of function declarations, string-literal unions
  instead of enums, explicit return types on exports, `undefined` rather than `null`. Prettier owns formatting.

ESLint enforces every rule it can, including limits on file and function size, nesting, complexity and
parameters: see the [configs preset](api/configs.md#micafoxconfigseslint). `pnpm lint` also runs
`.github/scripts/check-structure.sh` for the folder rules ESLint cannot check: files per folder, tests outside
`__tests__/` and empty folders, and `.github/scripts/check-actions.sh`: every action a workflow uses is pinned by its
commit SHA with the version in a comment (`owner/repo@<sha> # vX.Y.Z`), since a tag can be moved to other code.

## Making a change

1. **Design first.** A change to how parts work together updates [docs/architecture](architecture/overview.md) in
   the same PR, with an [ADR](adr/overview.md) when the choice is costly to reverse for users or peers.
2. **Public API.** A change to an export, option or environment variable updates [docs/api](api/overview.md) in the
   same PR.
3. **Protocol.** A change in `packages/protocol` stays backward-compatible or bumps `PROTOCOL_VERSION`:
   [changing the protocol](architecture/protocol.md#changing-the-protocol).
4. **SDK.** It runs in someone else's production app: never throw into, crash or block it; no sync I/O on the hot
   path; no new runtime dependency without an ADR. See [SDK rules](rules/sdk.md).
5. **Check.** `pnpm verify`, then open a pull request to `staging` with a [named](#naming) branch and title.

Coding rules for TypeScript, the SDK, the protocol, tests, docs and ADRs: [docs/rules](rules/). AI agents also
follow [AGENTS.md](../AGENTS.md): see [AI agents](#ai-agents).

## Naming

| Name           | Rule                                  | Example                    | [Checked](#checks) by |
| -------------- | ------------------------------------- | -------------------------- | --------------------- |
| Branch         | `<type>/<kebab-case>`, ≤ 50 chars     | `feat/sdk-snapshots`       | AI agents only        |
| Commit subject | `<type>[(<scope>)][!]: <desc>`, ≤ 100 | `feat(sdk): add snapshots` | git hooks, CI         |
| PR title       | same as a commit subject              | `fix(protocol): empty ids` | CI                    |

- **Branch.** Lowercase `a-z`, `0-9` and single `-`. Branch from an up-to-date `staging`. `main` is release-only and
  accepts pull requests only from `staging`. A wrong branch name is cheap to live with, so only AI agents are held
  to it.
- **Commit subject.** [Conventional Commits](https://www.conventionalcommits.org): type and scope in any case,
  scope of `a-z`, `0-9` and `-`, `!` for a breaking change, one space after `:`. PRs go to `staging` and are merged
  with merge commits, so every commit lands in history and must follow the rule; merge commits themselves are
  exempt. A pushed commit takes a reword and a force-push to fix, which is why the git hooks check it first.
- **PR title.** Becomes the merge commit's title. Rename a PR with `gh pr edit <number> --title "…"`; CI re-runs.
  Release PRs from `staging` into `main` check only the title.

Use one of these types; they name the kind of change in history, while versions and changelogs come from changesets:
[Releasing](#releasing). A change that spans several types is split into commits, or takes the main type and a
scope: `ci(infra): …`.

| Type       | For                                           |
| ---------- | --------------------------------------------- |
| `feat`     | new behavior for users of the packages        |
| `fix`      | bug fix for users of the packages             |
| `perf`     | faster or lighter, same behavior              |
| `refactor` | code change with the same behavior            |
| `docs`     | documentation only                            |
| `test`     | tests only                                    |
| `build`    | build, dependencies, package and tool configs |
| `ci`       | CI workflows, hooks and their scripts         |
| `chore`    | anything else that does not reach users       |
| `style`    | formatting only                               |
| `revert`   | reverts an earlier commit                     |

`.github/scripts/check-names.sh` is the source of these rules; CI and the git hooks run it, and it prints the rules
with examples on every failure. Check a name by hand: `bash .github/scripts/check-names.sh commit "<subject>"`.

## Signing commits

The rulesets of `staging` and `main` require a verified signature on every commit, and pull requests merge with merge
commits, so every commit of yours is checked as it is. [Checks](#checks) tell you early; this is how to pass them.

1. **Sign with an SSH key.** Use an existing key or create one with `ssh-keygen -t ed25519`, then:

   ```bash
   git config --global gpg.format ssh
   git config --global user.signingkey ~/.ssh/id_ed25519.pub
   git config --global commit.gpgsign true
   ```

2. **Add the key to GitHub** at [github.com/settings/keys](https://github.com/settings/keys) as a _Signing key_; an
   authentication key does not verify commits.
3. **Commit with a verified email.** The email of `git config user.email` must be verified at
   [github.com/settings/emails](https://github.com/settings/emails), or be your `<id>+<name>@users.noreply.github.com`
   address. Otherwise GitHub shows a valid signature as unverified (`no_user`).

A commit already pushed to your pull request is signed again with a rebase and a force-push to the PR branch; the
commits get new hashes:

```bash
git fetch origin
git rebase --exec 'git commit --amend --no-edit -S' origin/staging
git push --force-with-lease
```

If the email was the problem, fix `user.email` first and add `--reset-author` to the `--amend`.

## Checks

Each rule is checked as early as possible, where it is cheapest to fix. Every check prints `✓`, or what is wrong
and how to fix it.

```text
git commit ──▶ commit-msg ──▶ git push ──▶ pre-push ──▶ pull request ──▶ CI ──▶ review ──▶ merge
```

### On your machine

`pnpm install` points git at `.githooks/`:

| Hook         | Runs on      | Checks                                                                      |
| ------------ | ------------ | --------------------------------------------------------------------------- |
| `commit-msg` | `git commit` | the subject follows [Naming](#naming), before the commit exists             |
| `pre-push`   | `git push`   | subjects, [signatures](#signing-commits) of new commits, then `pnpm verify` |

- `pnpm verify` runs the lanes listed in the `verifyLanes` field of `package.json`, each a list of script names
  (`.github/scripts/verify.sh`, which `verify:brief` shares). The scripts of a lane run one after another; the lanes
  run at the same time, and the first failure stops them all. Lint, format and the tests of the tooling do not need
  `dist/`, so they run beside the chain that writes it; `typecheck` stays in the chain, since it builds the same
  `dist/` as `build`. Each step is
  shown as it starts (`▶ build`) and, as soon as it ends, with its time and all of its output, whole, so the lanes do
  not interleave; `verify:brief` shows no start, one line per green step and the first 40 and last 3 lines of a
  failing one.
- ESLint's cache is keyed by file content and does not see a type change in another file, so a local run can miss an
  error that CI, which starts without the cache, reports. `rm -r node_modules/.cache/eslint` forces a full lint.
- A green `pnpm verify` records its tree in `node_modules/.cache/micafox/` (`.github/scripts/verify-cache.sh`), and
  `pre-push` skips the run when the tree is the same: the Node version and the content of every tracked and untracked
  file. Any edit or other Node version means a full run; committing what was checked does not.
- Merge commits and `fixup!`, `squash!`, `amend!` commits pass `commit-msg`; `pre-push` stops the ones left
  unsquashed: run `git rebase -i --autosquash <base>`.
- `--no-verify` skips a hook once; CI still runs the same checks.
- No hooks, in a clone made before them or after `pnpm install --ignore-scripts`? Run `pnpm install` again or
  `git config core.hooksPath .githooks`. Turn them off with `git config --unset core.hooksPath`.

### On a pull request

CI runs on every pull request into `staging` or `main`, and again on each new commit or rename. The `verify` job
runs on Node 22.13 (the oldest 22.x the dev toolchain runs on) and Node 24; the `ci` job passes when both
legs pass. Steps, in order:

| Step              | Fails when                                                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Only staging      | a pull request into `main` comes from a branch other than `staging`                                                                                                      |
| PR title          | the title breaks [Naming](#naming); fix it with `gh pr edit <number> --title "…"`                                                                                        |
| Commit messages   | a non-merge commit subject breaks [Naming](#naming); skipped for release PRs from `staging`                                                                              |
| Commit signatures | into `staging`: GitHub does not verify a commit, see [Signing commits](#signing-commits)                                                                                 |
| Changesets        | into `staging`: a public package's shipped files changed without a changeset, or a `major` one at 0.x; a hub file changed without one for `@micafox/hub` or an empty one |
| No changeset left | into `main`: a changeset that names a package is left; merge the version PR first                                                                                        |
| Linter, Formatter | `pnpm lint` or `pnpm format` fails                                                                                                                                       |
| Open-core check   | `pnpm test:open-core` finds a module of `ee/` in the basic hub's bundle                                                                                                  |
| Build … Tests     | `pnpm build`, `pnpm typecheck` or `pnpm test` fails; coverage is checked once                                                                                            |
| Tests of the …    | `pnpm test:tools` fails on a script, `pnpm test:pack` on a tarball, or `pnpm test:build` on the build                                                                    |

Only the Node 22.13 leg runs the name steps, the signature step, the changeset steps, the linter, the formatter, the
open-core check, the typecheck and the coverage run (`pnpm test:coverage`): none of them depends on the Node version.
A new push to a pull request cancels the CI and CodeQL runs of its previous commit; a rename does not cancel the run
of a push.

The signature step runs `.github/scripts/check-signatures.sh` with the default read-only token, also on pull requests
from forks. The changeset steps run `.github/scripts/check-changesets.sh`; check a
branch before you push with `bash .github/scripts/check-changesets.sh pr`, after `git add`: it sees no untracked
file. The version PR and Dependabot skip the Changesets step.

On pull requests into `staging` the `docker` job runs `pnpm test:docker` once per base image (`node:22-slim`,
`node:22-alpine`, `node:24-slim`), in parallel, within 10 minutes each, and fails when the run left containers or
networks behind; `docker-result` passes when all three pass. A rename skips both, as it needs no rebuild. It is not
a required check yet.

The `dependency-review` job fails when the pull request adds a dependency with a known vulnerability of high
severity or worse. Dependabot pull requests skip the name steps. Dependabot opens one pull request a week into
`staging` that updates the pinned actions ([dependabot.yml](../.github/dependabot.yml)).

The `CodeQL` workflow scans the JavaScript/TypeScript code and the workflows on pull requests into `staging` and
`main`, on pushes to both and weekly; GitHub's `CodeQL` check fails when the pull request adds an alert of high
severity or worse, so an alert surfaces in the feature pull request, not first in the release one.

### Before merge

`main` and `staging` change only through pull requests: no direct or force pushes, no deletion. A pull request
merges when:

- `ci` and `dependency-review` are green;
- a [code owner](../.github/CODEOWNERS) approved it after its last push, and every review thread is resolved;
- every commit is [signed](#signing-commits) and verified by GitHub.

Pull requests are merged with merge commits only, so every commit lands in history as it is. Pull requests from
forks wait for a maintainer to approve their CI run.

### AI agents

The instructions for every AI agent live in [AGENTS.md](../AGENTS.md), the one file to edit, and the rules it
links in [docs/rules](rules/). Codex, Cursor and the Copilot coding agent read `AGENTS.md` by themselves, and Gemini
CLI through [.gemini/settings.json](../.gemini/settings.json). Claude Code reads [CLAUDE.md](../CLAUDE.md), which
imports `AGENTS.md` and adds only the skills, subagents and hooks of `.claude/`; `.claude/rules/` links each rule, so
Claude Code loads a rule when it reads or changes a file the rule's `paths` cover. Agents without hooks run the
checks of `AGENTS.md` themselves.

Claude Code runs these hooks from [.claude/settings.json](../.claude/settings.json) on top of the checks above:

| Hook             | Runs                         | Does                                                                       |
| ---------------- | ---------------------------- | -------------------------------------------------------------------------- |
| `guard-git.sh`   | before each shell command    | blocks bad branch names, work on `main`/`staging`, merges                  |
| `format-file.sh` | after each Edit or Write     | runs Prettier and `eslint --fix` on the file, reports what is left         |
| `stop-verify.sh` | before the agent ends a turn | requires a green `pnpm verify:changed` (`format` if only Markdown changed) |

`stop-verify.sh` checks only what changed, with `pnpm test:tools` when the tooling did, so a turn does not pay for the
bundling, the packs, the built output and the coverage run. It misses the end-to-end tests that start `src/` in a
child process: an agent hands its work over only after a green `pnpm verify:brief`, and `pre-push` runs the full
`pnpm verify` as CI does. Like `pre-push`, it skips the run on a tree `pnpm verify` already passed on. Agents are also
denied force-pushes, `gh pr merge` and edits to `pnpm-lock.yaml`.

`.claude/scripts/session-tokens.sh <session id>` prints the tokens a Claude Code session and its subagents used: API
calls, input split by the prompt cache, output and the largest context. Compare `/task` runs of similar cards with it
before and after a change to the workflow.

The project's status line, `.claude/scripts/status-line.sh`, shows the last `[n/N] <step>` line Claude Code wrote in
the session, the context its last request used and the 5-hour plan usage, such as
`[4/9] writing the tests · ctx 312k/1M 31% · 5h 42%`. It reads only what Claude Code passes it and the end of the
session's transcript, and leaves out what it cannot read.

## Releasing

`@micafox/sdk`, `@micafox/protocol` and `@micafox/configs` are published to npm with
[Changesets](https://github.com/changesets/changesets), each with its own version and `CHANGELOG.md`. Why:
[ADR 0021](adr/packages/0021-version-and-publish-the-packages-with-changesets.md). The private `@micafox/hub` is
versioned the same way, with its own `CHANGELOG.md`, but never published to npm or tagged; a release of a package it
depends on, such as `@micafox/protocol`, bumps it too
([ADR 0035](adr/packages/0035-release-the-hub-as-an-image-and-a-chart.md)). `pnpm test:pack` checks every
public package's tarball on each `pnpm verify`; the published `exports` come from `publishConfig.exports`, the repo's
`exports` without the `@micafox/source` condition, so change both together.

```text
PR + changeset ──▶ staging ──▶ version PR into staging ──▶ release PR into main ──▶ npm, tags, GitHub Releases
```

1. **Describe the change.** A pull request that changes what a public package ships adds a changeset with
   `pnpm changeset`: the packages, the bump and one line for their users. While a package is 0.x, a breaking change
   is `minor`; CI rejects `major`. What ships is set by `changedFilePatterns` in `.changeset/config.json`: sources,
   the configs' preset folders, `tsconfig*.json`, `package.json` and `README.md`, without tests. A change there that users do not see,
   such as a script or a dev dependency in `package.json`, takes `pnpm changeset --empty`. Any change to a file of
   the hub other than a test takes a changeset for `@micafox/hub` or an empty one: [The hub](#the-hub).
2. **Version.** Each push to `staging` with changesets opens or updates `chore(release): version packages` from
   `changeset-release/staging` into `staging`: it bumps the versions, writes the changelogs and deletes the changesets
   it applied. A GitHub App opens it and signs its commits, so CI runs on it and a code owner approves it like any
   other. Empty changesets alone open no version pull request. `pnpm version-packages` runs `changeset version` and
   then `.github/scripts/sync-sdk-version.sh`, which keeps `SDK_VERSION` equal to the SDK's `package.json`. To run it
   without a new push, such as after a run that failed to start, use Actions → Version PR → Run workflow on `staging`.

   It needs a one-time setup by a repository admin: a GitHub App with Contents and Pull requests write, installed on
   this repository and not in the ruleset's bypass list; an environment `release-pr` whose deployment branches are
   `staging` only; and in it the secrets `RELEASE_APP_CLIENT_ID` and `RELEASE_APP_PRIVATE_KEY` of the App. The
   repository admits only GitHub's own actions, those of verified creators and `pnpm/action-setup@*`, so add
   `changesets/action@*` to the allowed actions under Settings → Actions → General; without it
   `.github/workflows/version-pr.yml` ends in `startup_failure` before any step runs.

3. **Release.** Merge the version pull request last, then open the release pull request from `staging` into `main`;
   CI rejects it while a changeset is left. After the merge, the publish job waits for approval in the `npm`
   environment, then publishes every version not yet on npm, with provenance, and adds a
   `@micafox/<package>@<version>` tag and a GitHub Release with the version's changelog section for each. The
   workflow is `.github/workflows/release.yml`; it runs on Node 24 with npm >= 11.5.1, and only its job has
   `id-token: write` and `contents: write`. `.github/scripts/release-github.sh` adds the Releases.

   It needs a one-time setup by a repository admin: an environment `npm` with a required reviewer and `main` as its
   only deployment branch.

4. **When it fails.** Re-run the publish job: it publishes what is missing and adds the missing tags and Releases. A
   published version cannot be taken back: `npm deprecate` it and release a fix through `staging`.
5. **A package's first publish.** npm configures a trusted publisher only for a package that exists, so the first
   release of each package goes through a token and every later one through OIDC:
   1. Create a granular npm token: name `micafox-first-publish`, expiration 7 days, read and write for the `@micafox`
      scope only, "Bypass two-factor authentication" on, since CI cannot answer a one-time password. Add it as the
      secret `NPM_TOKEN` of the `npm` environment.
   2. Release as above. With `NPM_TOKEN` set the job publishes with it, still with provenance. npm first creates a
      `0.0.0-stage` placeholder of a new package, and its page may show that placeholder for a few minutes.
   3. On npmjs.com, in the package's Settings, add a Trusted Publisher: GitHub Actions, organization
      `MicaFox-Platform`, repository `MicaFox`, workflow `release.yml`, environment `npm`, with "Allow npm publish"
      on: without it OIDC allows only `npm stage publish`, which `changeset publish` does not use. Under Publishing
      access choose "Require two-factor authentication and disallow bypass 2fa tokens".
   4. Delete only the secret `NPM_TOKEN`, not the `npm` environment: without the environment the job's next run
      creates it with no reviewer and no branch rule. Revoke the token on npm. Without it the job publishes through
      OIDC.
   5. Release once more within 48 hours, with a patch changeset if nothing else is pending: npm keeps a new Trusted
      Publisher pending until it publishes once, and shows the deadline on the package's Settings page.
