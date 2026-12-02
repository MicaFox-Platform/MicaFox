import { sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";

import { startDebuggerHub } from "../../../../test/server/debugger-hub.js";
import type { DebuggerHub } from "../../../../test/server/debugger-hub.js";

let started: DebuggerHub | undefined;

afterEach(async () => {
  await started?.stop();
  started = undefined;
});

const start = async (): Promise<DebuggerHub> => {
  started = await startDebuggerHub();
  return started;
};

// Creates a breakpoint on `file`, a second apart from the one before, so the newest-first order is plain
const create = async (debuggerHub: DebuggerHub, body: Record<string, unknown>): Promise<string> => {
  debuggerHub.advance(1000);
  const reply = await debuggerHub.post("owner", `/environments/${debuggerHub.environmentId}/breakpoints`, {
    line: 1,
    ...body,
  });
  return String(reply.body.id);
};

// Sets the fields no route sets, or sets in one go, straight in the table
const setRow = async (
  debuggerHub: DebuggerHub,
  breakpointId: string,
  fields: { hits?: number; enabled?: boolean; expiredMsAgo?: number },
): Promise<void> => {
  const expiresAt =
    fields.expiredMsAgo === undefined ? undefined : new Date(debuggerHub.now() - fields.expiredMsAgo).toISOString();
  await debuggerHub.query(sql`update debugger_breakpoints set
    hits = coalesce(${fields.hits ?? null}::int, hits),
    enabled = coalesce(${fields.enabled ?? null}::boolean, enabled),
    expires_at = coalesce(${expiresAt ?? null}::timestamptz, expires_at)
    where id = ${breakpointId}`);
};

const listOf = (debuggerHub: DebuggerHub, query = ""): string =>
  `/environments/${debuggerHub.environmentId}/breakpoints${query}`;

const filesOf = (body: Record<string, unknown>): unknown[] =>
  (body.items as Array<Record<string, unknown>>).map((item) => item.file);

describe("GET /api/v1/debugger/environments/{environmentId}/breakpoints", () => {
  it("lists the environment's breakpoints newest first, a page at a time", async () => {
    const debuggerHub = await start();
    await create(debuggerHub, { file: "src/a.ts" });
    await create(debuggerHub, { file: "src/b.ts" });
    await create(debuggerHub, { file: "src/c.ts" });

    const first = await debuggerHub.get("member", listOf(debuggerHub, "?limit=2"));
    const second = await debuggerHub.get(
      "member",
      listOf(debuggerHub, `?limit=2&cursor=${String(first.body.nextCursor)}`),
    );

    expect([filesOf(first.body), filesOf(second.body), second.body.nextCursor]).toEqual([
      ["src/c.ts", "src/b.ts"],
      ["src/a.ts"],
      undefined,
    ]);
  });

  it("derives each state, with disabled before expired before done", async () => {
    const debuggerHub = await start();
    const ids = {
      active: await create(debuggerHub, { file: "active.ts" }),
      disabled: await create(debuggerHub, { file: "disabled.ts" }),
      expired: await create(debuggerHub, { file: "expired.ts" }),
      done: await create(debuggerHub, { file: "done.ts", hitLimit: 3 }),
    };
    await setRow(debuggerHub, ids.disabled, { enabled: false, expiredMsAgo: 1000, hits: 100 });
    await setRow(debuggerHub, ids.expired, { expiredMsAgo: 1000, hits: 100 });
    await setRow(debuggerHub, ids.done, { hits: 3 });

    const states = await Promise.all(
      ["active", "disabled", "expired", "done"].map(async (state) =>
        filesOf((await debuggerHub.get("member", listOf(debuggerHub, `?state=${state}`))).body),
      ),
    );
    const one = await debuggerHub.get("member", `/breakpoints/${ids.expired}`);

    expect([states, one.body.state]).toEqual([
      [["active.ts"], ["disabled.ts"], ["expired.ts"], ["done.ts"]],
      "expired",
    ]);
  });

  it("shows a breakpoint expired once the hub's clock passes its expiry", async () => {
    const debuggerHub = await start();
    const id = await create(debuggerHub, { file: "src/a.ts", expiresInMs: 60_000 });

    debuggerHub.advance(60_000);
    const reply = await debuggerHub.get("member", `/breakpoints/${id}`);

    expect(reply.body.state).toBe("expired");
  });

  it("filters by a prefix of the file, taking % and _ as themselves", async () => {
    const debuggerHub = await start();
    await create(debuggerHub, { file: "src/orders/checkout.ts" });
    await create(debuggerHub, { file: "src/orders_v2/checkout.ts" });
    await create(debuggerHub, { file: "src/cart.ts" });
    await create(debuggerHub, { file: "src%/odd.ts" });

    const files = await Promise.all(
      ["./src/orders", "src/orders_", "src%", "src/x"].map(async (prefix) =>
        filesOf((await debuggerHub.get("member", listOf(debuggerHub, `?file=${encodeURIComponent(prefix)}`))).body),
      ),
    );

    expect(files).toEqual([
      ["src/orders_v2/checkout.ts", "src/orders/checkout.ts"],
      ["src/orders_v2/checkout.ts"],
      ["src%/odd.ts"],
      [],
    ]);
  });

  it("keeps the keys of labels as written", async () => {
    // Built from entries: a label key is the user's, written as they wrote it
    const labels = Object.fromEntries([["k8s_namespace", "prod"]]);
    const debuggerHub = await start();
    const id = await create(debuggerHub, { file: "src/a.ts", labels });

    const one = await debuggerHub.get("member", `/breakpoints/${id}`);
    const same = await debuggerHub.patch("member", `/breakpoints/${id}`, { labels });

    expect([one.body.labels, same.body.revision]).toEqual([labels, 1]);
  });

  it("answers 400 validation to a cursor the hub did not make", async () => {
    const debuggerHub = await start();

    const reply = await debuggerHub.get("member", listOf(debuggerHub, "?cursor=bm90LWEtY3Vyc29y"));

    expect([reply.status, reply.body.type]).toEqual([400, "urn:micafox:problem:validation"]);
  });

  it("answers 404 for another organization's environment", async () => {
    const debuggerHub = await start();

    const reply = await debuggerHub.get("stranger", listOf(debuggerHub));

    expect(reply.status).toBe(404);
  });
});

describe("GET /api/v1/debugger/breakpoints/{breakpointId}", () => {
  it("answers the breakpoint to every member of its organization", async () => {
    const debuggerHub = await start();
    const id = await create(debuggerHub, { file: "src/a.ts" });

    const reply = await debuggerHub.get("member", `/breakpoints/${id}`);

    expect([reply.status, reply.body]).toEqual([
      200,
      expect.objectContaining({
        id,
        file: "src/a.ts",
        createdBy: { id: debuggerHub.users.owner, name: expect.any(String) as unknown },
      }),
    ]);
  });

  it("answers a creator who left the organization by id only", async () => {
    const debuggerHub = await start();
    const reply = await debuggerHub.post("member", `/environments/${debuggerHub.environmentId}/breakpoints`, {
      file: "src/a.ts",
      line: 1,
    });
    await debuggerHub.query(sql`delete from memberships where user_id = ${debuggerHub.users.member}`);

    const after = await debuggerHub.get("owner", `/breakpoints/${String(reply.body.id)}`);

    expect(after.body.createdBy).toEqual({ id: debuggerHub.users.member });
  });

  it("answers 404 to a member of another organization and to an unknown id", async () => {
    const debuggerHub = await start();
    const id = await create(debuggerHub, { file: "src/a.ts" });

    const replies = [
      await debuggerHub.get("stranger", `/breakpoints/${id}`),
      await debuggerHub.get("owner", "/breakpoints/7d2f7c5e-3b1a-4c4e-9b0a-2f6d1e0c9a11"),
    ];

    expect(replies.map((reply) => reply.status)).toEqual([404, 404]);
  });
});
