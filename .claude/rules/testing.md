---
paths:
  - "**/*.test.ts"
  - "**/*.test.tsx"
  - "**/*.test-d.ts"
  - "packages/*/test/**"
  - "hub/*/test/**"
  - "ee/*/test/**"
  - "sandbox/**/tests/**"
  - "tools/testkit/**"
---

# Testing

A test exists to fail when the behavior breaks. Coverage (≥ 80%, enforced by `pnpm test:coverage` and CI) is the
floor, not the goal: a line that runs without an assertion about its result is not tested.

## What to test

- Behavior through the public surface, not private helpers or call order. (Testing BP 1.4)
- Every acceptance criterion of the card maps to at least one test.
- The failure path: SDK code proves it does not throw into or block the host app. (Node BP 2.8)
- No test exists only to raise coverage or to restate what the compiler already checks. No assertion repeats the
  arrange step (`expect(hello.type).toBe("hello")` right after writing it) or pins a value to satisfy a lint rule.
- No tests of test code: a helper, a fake or the fake hub is proven by the tests that run on it. The exception is a
  helper whose bug would let other tests pass on wrong data or make them depend on the machine, which the tests
  that run on it cannot show: the reset of the shared test database (`hub/core/test/db/__tests__/`) and the
  environment the end-to-end tests give their processes (`tools/testkit/src/__tests__/processes.test.ts`).
- A line no meaningful test can reach is excluded in the root `vitest.config.ts` with a comment saying why, or named
  in the PR hand-over. Never cover it with a hollow test.
- Before finishing, ask of each test: would it fail if the code under test returned a wrong value? If not, fix it.

## At what level

A case is proven once, at the lowest level that can prove it; a level above adds only what it alone can show.

- Logic (a calculation, a parse, a state, a decision) is a unit test of its pure module, with no database, server or
  process. A route or a job then gets one test that its logic is wired in, not every case again.
- What Postgres decides (SQL, row-level security, constraints, `ON CONFLICT`, two requests racing) runs on a real
  database: PGlite in `pnpm verify`, Postgres 15 and 18 in CI. Never mock the database or Kysely: a mock of SQL passes
  whatever the SQL says.
- An HTTP contract, such as a 400 on a bad body, runs on the file's shared hub: the hub's own error format is part of
  it, and a request there costs milliseconds.
- A real process only where the process is the behavior: a script's output and exit code, the built hub, the SDK in
  an app. A program the script under test calls may be a fake on the `PATH`, such as `gh`, unless what it does is
  what the test checks: `check-packs.sh` checks what `pnpm pack` packs, so it runs the real one.

## Setup and determinism

- What is expensive to start, a database, a hub or an ESLint, starts once per file and is reset between tests
  (`openSharedTestDatabase`, a hub per file). A test starts its own only when it tests the start itself: migrations,
  the seed, a readiness step, a stop.
- A test gives the same result on any machine, alone or with others, on CI or not:
  - no real time: a manual clock, or an event awaited with `waitForEvent` (8 s, under the test's 10 s), never
    `vi.waitFor` with its 1 s default on real work;
  - no assertion on data the test did not make, such as rows a seed adds with random ids;
  - a script or git that a `tools/testkit` test runs gets `cleanEnv()`, never `process.env`, so a shell's Corepack or
    git config cannot reach it;
  - a port comes from listening on port 0 and is kept. Only a hub outside test mode, which must be told its public
    URL before it binds, gets a port freed just before its start.
- A test that fails sometimes on working code is a bug: fix its cause, never rerun until green or raise a timeout
  to hide it.

## Where tests live

A folder lists only the code it runs; its tests sit one level down, in its own `__tests__/` (`pnpm lint`).

- A unit test lives in the `__tests__/` of the folder that holds its module: `connection/__tests__/hello.test.ts`
  tests `connection/hello.ts`. A sub-component with tests has its own `__tests__/`; a `__tests__/` never holds the
  tests of a sibling, parent or child folder.
- `__tests__/` holds only `*.test.ts`, `*.test.tsx` and `*.test-d.ts` files, no subfolders and no helpers. A file is
  named after its module: `hello.test.ts`, or `hub-connector-connect.test.ts` when a module needs several, one per
  behavior.
- A test that is not about one folder lives in the package's `test/` (`packages/<name>/test/`, `hub/<name>/test/`),
  never in `src/`:
  - examples of `docs/api/` and their copies: `test/docs/<doc>.test.ts` and `test/docs/<doc>-<example>.test-d.ts`;
  - checks of the lint boundaries of the package's components: `test/boundaries.test.ts`;
  - helpers and fixtures shared by tests: `test/<component>/`;
  - end-to-end tests: `test/e2e/` (below).
- A sandbox app's end-to-end tests of the whole system, with its own part of the harness: `sandbox/<name>/tests/` or
  `sandbox/frameworks/<name>/tests/` (below). What every example shares, the process runner and the fake hub, lives in
  `tools/testkit/src/`; checks that span the examples, such as their `.env.example` files, and of the
  repository's scripts (`.github/scripts/`, `.claude/scripts/`) live in `tools/testkit/test/`. They test the
  tooling, not the product: `pnpm test:tools` runs every test of `tools/testkit` but the Docker ones, as a step of
  `pnpm verify` and of CI, never `pnpm test`.

## How

- Name tests `it("does X when Y")`; one behavior per test; no logic (`if`, loops) inside a test. (Testing BP 1.1)
- Arrange, act, assert, separated by blank lines; act and assert are usually one line each. (Testing BP 1.2)
- Data lives in the test: realistic, with only the fields that affect the result; a small factory with overrides
  when it repeats. No shared mutable fixtures. (Testing BP 1.6, 1.9, 2.7)
- Mock only at boundaries: transport, time, `node:inspector`, a program a script calls. Never mock the module under
  test. Fake timers, never real waits. (Testing BP 1.5)
- Assert the outcome (returned value, emitted message, state, log), not that a function was called. A fake at a
  boundary records what it was given, and the test asserts the whole record: `toHaveBeenCalledWith` also passes when
  the event went out twice.
- Expect errors, do not catch them: `await expect(run()).rejects.toThrow(BreakpointError)`. (Testing BP 1.10)
- Snapshots only inline and only a few lines long. (Testing BP 1.8)

## End-to-end tests

- They prove what unit tests can only fake: a real process, environment, console, event loop and exit. Keep them to
  what a real process adds; each one starts a process.
- A package's own: `packages/<name>/test/e2e/<component>/`, with a fixture app started as a child process, a harness
  that drives it, and one `<behavior>.test.ts` per behavior of the component, one `it` per scenario. They may import the
  package's sources by relative path, since they live in it. The whole system: in `sandbox/<name>/tests/` or
  `sandbox/frameworks/<name>/tests/`, through the public API only, with the example's harness beside them; it starts
  the example's own `src/` and the fake hub as child processes through `@micafox/testkit`, imported by package name.
- A real process runs on real time: never assert what a time limit can cut, such as a snapshot's values beyond the
  handler's own variables, which a pause lists first. Check content in the SDK's tests on the real V8 with a stopped
  clock (`packages/sdk/test/capture/real-pause.ts`). An end-to-end test waits for an event until its timeout, such as
  `fetchUntilSnapshot()`; it never repeats an assertion a fixed number of times.
- A run ends when the process exits by itself; a deadline after the last request only kills one that never does, and
  a run that fails earlier kills its process. No sleeps and no assertion on elapsed real time: order is shown by
  markers the fixture writes to the same output as the code under test.

## Type tests

- Only for public types whose shape is the contract (protocol, SDK public API): what a user can and cannot write.
- They live in `__tests__/<module>.test-d.ts` beside the module's tests (doc examples: see above) and use `expectTypeOf` and `assertType` only, never a
  runtime `expect`. Vitest does not run them; `pnpm typecheck` compiles them and fails on a broken assertion.
- A rejected shape: `// @ts-expect-error <reason>` directly above `assertType<T>(...)`, with the wrong field on the
  first line of the call, where tsc reports it.

```ts
// Bad: spies on internals; a type check padded with a runtime assertion
it("works", () => {
  const spy = vi.spyOn(manager, "internalSet");
  manager.add(bp);
  expect(spy).toHaveBeenCalled();
});
it("accepts a welcome", () => {
  const welcome: Welcome = { version: 1, type: "welcome" };
  expect(welcome.type).toBe("welcome");
});

// Good: index.test.ts
it("returns an error result when the inspector session is closed", async () => {
  const manager = createManager(closedSession());

  const result = await manager.add(bp);

  expect(result).toEqual({ ok: false, reason: "session-closed" });
});

// Good: index.test-d.ts
it("rejects a breakpoint without a line", () => {
  // @ts-expect-error line is required
  assertType<Breakpoint>({ id: "bp-1", file: "src/orders/checkout.ts" });
});
```

Source: [JavaScript Testing Best Practices](https://github.com/goldbergyoni/javascript-testing-best-practices).
