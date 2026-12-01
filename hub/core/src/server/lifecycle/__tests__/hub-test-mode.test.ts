import { sql } from "kysely";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, inject } from "vitest";

import { emptyFeature, protocolModule } from "../../../../test/feature/fixtures.js";
import { connectSdk, helloOf, openSdk } from "../../../../test/sdk-endpoint/sdk-client.js";
import { envOf, TEST_MODE_LINES } from "../../../../test/server/env.js";
import { captureLog } from "../../../../test/server/log-capture.js";
import type { LogCapture } from "../../../../test/server/log-capture.js";
import { createHub } from "../index.js";
import type { Hub, HubOptions } from "../index.js";

const PASSWORD = "a given password";
const KEY = `mfx_pk_${"g".repeat(43)}`;

const hubs: Hub[] = [];
const folders: string[] = [];

afterEach(async () => {
  await Promise.all(hubs.splice(0).map(async (hub) => await hub.stop()));
  await Promise.all(
    folders.splice(0).map(async (folder) => {
      await rm(folder, { recursive: true, force: true });
    }),
  );
});

interface Started {
  hub: Hub;
  url: string;
  log: LogCapture;
  started: Record<string, unknown>;
}

const hubOptionsOf = (lines: readonly string[]): Omit<HubOptions, "logStream"> => ({
  env: envOf(lines),
  version: "1.2.3",
  build: "basic-hub",
  features: [emptyFeature("debugger", { protocol: protocolModule("debugger") })],
  pgliteSeed: inject("pgliteSeed"),
});

// Test mode on PGlite in `folder`, which a second hub can start on again
const folderLines = (folder: string): string[] => [
  ...TEST_MODE_LINES.filter((line) => !line.startsWith("MICAFOX_DATABASE_URL=")),
  `MICAFOX_DATABASE_URL=pglite:${path.join(folder, "data")}`,
];

const startHub = async (lines: readonly string[] = TEST_MODE_LINES): Promise<Started> => {
  const log = captureLog();
  const hub = createHub({ ...hubOptionsOf(lines), logStream: log.stream });
  hubs.push(hub);
  const running = await hub.start();
  await running.ready;
  const started = log.lines().find((line) => line.msg === "hub.started") ?? {};
  return { hub, url: running.url, log, started };
};

const login = async (url: string, password: string): Promise<{ status: number; cookie: string; body: unknown }> => {
  const response = await fetch(`${url}/api/v1/session`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: url },
    body: JSON.stringify({ email: "owner@micafox.test", password }),
  });
  return {
    status: response.status,
    cookie: response.headers.getSetCookie()[0]?.split(";")[0] ?? "",
    body: await response.json(),
  };
};

const api = async (
  session: { url: string; cookie: string },
  route: string,
  body?: { name: string },
): Promise<unknown> => {
  const { url, cookie } = session;
  const response = await fetch(`${url}${route}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { cookie, origin: url, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  return await response.json();
};

describe("the hub in test mode", () => {
  it("takes a free port and the public URL from it", async () => {
    const { url, started } = await startHub();

    expect(url).toMatch(/^http:\/\/localhost:[1-9]\d*$/);
    expect(started).toMatchObject({ url, sdkUrl: `${url.replace("http", "ws")}/sdk` });
  });

  it("logs a warning that it accepts SDK connections without a key", async () => {
    const { log } = await startHub();

    const warning = log.lines().find((line) => line.level === "warn" && String(line.msg).startsWith("Test mode"));
    expect(warning?.msg).toContain("without a project key");
  });

  it("logs the seeded ids and the generated password and key in hub.started, which a test logs in with", async () => {
    const { url, started } = await startHub();

    const { testPassword, testProjectKey, orgId, projectId, environmentId } = started as Record<string, string>;
    expect(testProjectKey).toMatch(/^mfx_pk_[\w-]{43}$/);
    expect([orgId, projectId, environmentId].map((id) => typeof id)).toEqual(["string", "string", "string"]);
    const session = await login(url, testPassword ?? "");
    expect(session).toMatchObject({
      status: 200,
      body: { user: { email: "owner@micafox.test" }, memberships: [{ orgId, orgName: "Test", role: "owner" }] },
    });
    expect(
      (await api({ url, cookie: session.cookie }, `/api/v1/orgs/${orgId ?? ""}/projects`)) as {
        items: Array<{ id: string }>;
      },
    ).toMatchObject({ items: [{ id: projectId }] });
  });

  it("leaves a given password and key out of hub.started, and seeds them", async () => {
    const { url, started } = await startHub([
      ...TEST_MODE_LINES,
      `MICAFOX_TEST_PASSWORD=${PASSWORD}`,
      `MICAFOX_TEST_PROJECT_KEY=${KEY}`,
    ]);

    expect(Object.keys(started)).not.toContain("testPassword");
    expect(Object.keys(started)).not.toContain("testProjectKey");
    expect((await login(url, PASSWORD)).status).toBe(200);
    const client = await openSdk(url, KEY);
    expect((await client.hello()).type).toBe("welcome");
  });

  it("makes no setup token, so the setup route finds the hub claimed", async () => {
    const { url, log } = await startHub();

    const response = await fetch(`${url}/api/v1/setup`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: url },
      body: JSON.stringify({
        token: "x",
        orgName: "A",
        name: "A",
        email: "a@a.test",
        password: "a long enough password",
      }),
    });

    expect(response.status).toBe(404);
    expect(log.text()).not.toContain("setup-token");
  });

  it("lets an SDK without a key join the seeded environment, and lists its instance there", async () => {
    const { url, started } = await startHub();
    const { testPassword, environmentId } = started as Record<string, string>;
    const keyless = await openSdk(url);

    const welcome = await keyless.hello(helloOf({ instanceId: "keyless-1" }));

    expect(welcome.modules).toEqual(["debugger"]);
    const { cookie } = await login(url, testPassword ?? "");
    const listed = (await api({ url, cookie }, `/api/v1/environments/${environmentId ?? ""}/instances`)) as {
      items: Array<{ id: string; online: boolean }>;
    };
    expect(listed.items).toMatchObject([{ id: "keyless-1", online: true }]);
  });

  it("asks an SDK without a key to back off once the seeded key is revoked", async () => {
    const { url, started } = await startHub();
    const { testPassword, environmentId } = started as Record<string, string>;
    const { cookie } = await login(url, testPassword ?? "");
    const keys = (await api({ url, cookie }, `/api/v1/environments/${environmentId ?? ""}/keys`)) as {
      items: Array<{ id: string }>;
    };
    const keyless = await openSdk(url);

    await fetch(`${url}/api/v1/keys/${keys.items[0]?.id ?? ""}`, {
      method: "DELETE",
      headers: { cookie, origin: url },
    });

    expect(await keyless.closed).toEqual({ code: 1008 });
    expect(await connectSdk(url)).toMatchObject({ status: 503 });
  });

  it("warns that a given password and key are ignored on a folder that holds the seed", async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "micafox-test-mode-"));
    folders.push(folder);
    const lines = folderLines(folder);
    const first = await startHub(lines);
    await first.hub.stop();

    const second = await startHub([...lines, `MICAFOX_TEST_PASSWORD=${PASSWORD}`, `MICAFOX_TEST_PROJECT_KEY=${KEY}`]);

    expect(second.log.text()).toContain("are ignored");
    expect(first.log.text()).not.toContain("are ignored");
  });

  it("still checks a key that is sent", async () => {
    const { url } = await startHub();

    const refused = await connectSdk(url, { token: `mfx_pk_${"u".repeat(43)}` });

    expect(refused).toMatchObject({ status: 403 });
  });

  it("refuses an SDK without a key outside test mode with 401, and logs no seed in hub.started", async () => {
    const { url, started } = await startHubOutsideTestMode();

    expect(await connectSdk(url)).toMatchObject({ status: 401 });
    expect(started).not.toHaveProperty("url");
    expect(started).not.toHaveProperty("orgId");
    expect(started).not.toHaveProperty("testPassword");
  });

  it("does not turn ready on a folder that holds another organization", async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "micafox-test-mode-"));
    folders.push(folder);
    const lines = folderLines(folder);
    const first = await startHub(lines);
    await first.hub.db.system("test: add another organization", async (trx) => {
      await sql`insert into orgs (name) values ('Acme')`.execute(trx);
    });
    await first.hub.stop();
    const log = captureLog();
    const hub = createHub({ ...hubOptionsOf(lines), logStream: log.stream });
    hubs.push(hub);

    const running = await hub.start();

    await expect(running.ready).rejects.toMatchObject({
      cause: { name: "TestSeedError", message: "The database holds organizations that are not the test seed" },
    });
    expect(log.lines().map((line) => line.msg)).not.toContain("hub.started");
  });

  it("reuses a folder that holds the seed: the same ids, no new secrets, and what a test made", async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "micafox-test-mode-"));
    folders.push(folder);
    const lines = folderLines(folder);
    const first = await startHub(lines);
    const { testPassword, orgId } = first.started as Record<string, string>;
    const { cookie } = await login(first.url, testPassword ?? "");
    await api({ url: first.url, cookie }, `/api/v1/orgs/${orgId ?? ""}/projects`, { name: "kept" });
    await first.hub.stop();

    const second = await startHub(lines);

    expect(second.started).toMatchObject({
      orgId,
      projectId: first.started.projectId,
      environmentId: first.started.environmentId,
    });
    expect(Object.keys(second.started)).not.toContain("testPassword");
    expect((await login(second.url, testPassword ?? "")).status).toBe(200);
    const again = await login(second.url, testPassword ?? "");
    const projects = (await api({ url: second.url, cookie: again.cookie }, `/api/v1/orgs/${orgId ?? ""}/projects`)) as {
      items: Array<{ name: string }>;
    };
    expect(projects.items.map((project) => project.name)).toEqual(["kept", "test"]);
  });
});

// Outside test mode the public URL is a setting, so it names a port that is free now
const startHubOutsideTestMode = async (): Promise<Started> => {
  const probe = net.createServer();
  await new Promise<void>((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const { port } = probe.address() as net.AddressInfo;
  await new Promise<void>((resolve) =>
    probe.close(() => {
      resolve();
    }),
  );
  return await startHub([
    "MICAFOX_DATABASE_URL=pglite:memory",
    "MICAFOX_HOST=127.0.0.1",
    `MICAFOX_PORT=${String(port)}`,
    `MICAFOX_PUBLIC_URL=http://localhost:${String(port)}`,
  ]);
};
