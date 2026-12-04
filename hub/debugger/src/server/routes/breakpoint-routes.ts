import { HttpProblem } from "@micafox/hub-core";
import type { FeatureAccess, HubApp, OrgContext } from "@micafox/hub-core";
import { pageOf } from "@micafox/hub-core/schema";
import type { Transaction } from "kysely";

import {
  breakpointParams,
  breakpointReply,
  changeBody,
  createBody,
  DEFAULT_EXPIRES_IN_MS,
  DEFAULT_HIT_LIMIT,
  environmentParams,
  listQuery,
  MAX_ACTIVE_BREAKPOINTS,
} from "../../schema/index.js";
import type { BreakpointReply, ChangeRequest } from "../../schema/index.js";
import {
  countActive,
  deleteBreakpoint,
  fieldsOf,
  findBreakpoint,
  findEnvironment,
  insertBreakpoint,
  listBreakpoints,
  lockBreakpoint,
  lockEnvironment,
  normalizeFile,
  planChange,
  toReply,
  updateBreakpoint,
} from "../breakpoints/index.js";
import type { BreakpointRow, FieldChanges } from "../breakpoints/index.js";
import type { DebuggerRuntime } from "../protocol.js";

// What a breakpoint with no instance online counts: nothing
const NO_INSTANCES: BreakpointReply["instances"] = {
  active: 0,
  error: 0,
  pending: 0,
  rateLimited: 0,
  expired: 0,
  unknown: 0,
  noAnswer: 0,
};

/** The SDK module whose state a change of a breakpoint resends. */
const MODULE = "debugger";

// What a route that changed a breakpoint hands over once the transaction committed
interface Committed {
  context: OrgContext;
  environmentId: string;
  breakpointId: string;
}

const invalidFile = (): HttpProblem =>
  new HttpProblem("validation", {
    detail: "file: must be a path in the repository of at most 1024 characters, without ./ or a leading /",
    errors: [{ path: "/file", in: "body", message: "must be a path in the repository of at most 1024 characters" }],
  });

const requireFile = (raw: string): string => {
  const file = normalizeFile(raw);
  if (file === undefined) {
    throw invalidFile();
  }
  return file;
};

const tooManyActive = (): HttpProblem =>
  new HttpProblem("conflict", {
    detail: `The environment already has ${String(MAX_ACTIVE_BREAKPOINTS)} active breakpoints`,
  });

const nothingToChange = (): HttpProblem =>
  new HttpProblem("validation", {
    detail: "body: names nothing to change",
    errors: [{ path: "", in: "body", message: "names nothing to change" }],
  });

// The answer for rows of the organization of `context`, with their creators' names read once
const repliesOf = async (
  access: FeatureAccess,
  read: { db: Transaction<unknown>; context: OrgContext; rows: readonly BreakpointRow[]; runtime: DebuggerRuntime },
): Promise<BreakpointReply[]> => {
  const names = await access.memberNames(
    read.db,
    read.context,
    read.rows.map((row) => row.createdBy),
  );
  const nowMs = access.now();
  const summaries = read.runtime.summarize(read.rows, nowMs);
  return read.rows.map((row, index) => toReply(row, { names, nowMs, instances: summaries[index] ?? NO_INSTANCES }));
};

const replyOf = async (
  access: FeatureAccess,
  read: { db: Transaction<unknown>; context: OrgContext; row: BreakpointRow; runtime: DebuggerRuntime },
): Promise<BreakpointReply> => {
  const names = await access.memberNames(read.db, read.context, [read.row.createdBy]);
  const nowMs = access.now();
  const [instances] = read.runtime.summarize([read.row], nowMs);
  return toReply(read.row, { names, nowMs, instances: instances ?? NO_INSTANCES });
};

// After the commit: the open screens and the SDKs of the environment learn of the change
const announce = async (access: FeatureAccess, committed: Committed): Promise<void> => {
  access.publish(committed.context, {
    type: "debugger.breakpoint.changed",
    environmentId: committed.environmentId,
    data: { breakpointId: committed.breakpointId, environmentId: committed.environmentId },
  });
  await access.sdk.resend(committed.environmentId, MODULE);
};

// The fields a body sets, without the revision it was read at; `file` in the form the hub keeps
const changesOf = (body: ChangeRequest): FieldChanges => ({
  enabled: body.enabled,
  expiresInMs: body.expiresInMs,
  hitLimit: body.hitLimit,
  limits: body.limits,
  file: body.file === undefined ? undefined : requireFile(body.file),
  line: body.line,
  service: body.service,
  labels: body.labels,
});

const addListRoute = (app: HubApp, access: FeatureAccess, runtime: DebuggerRuntime): void => {
  app.get(
    "/environments/:environmentId/breakpoints",
    { schema: { params: environmentParams, querystring: listQuery, response: { 200: pageOf(breakpointReply) } } },
    async (request) =>
      await access.inOwningOrg(request, async (db, context) => {
        const environment = await findEnvironment(db, request.params.environmentId);
        if (environment === undefined) {
          return undefined;
        }
        access.requireCan(context, "debugger.breakpoint.read");
        const page = await listBreakpoints(db, { environmentId: environment.id, nowMs: access.now() }, request.query);
        const items = await repliesOf(access, { db, context, rows: page.rows, runtime });
        return page.nextCursor === undefined ? { items } : { items, nextCursor: page.nextCursor };
      }),
  );
};

const addCreateRoute = (app: HubApp, access: FeatureAccess, runtime: DebuggerRuntime): void => {
  app.post(
    "/environments/:environmentId/breakpoints",
    { schema: { params: environmentParams, body: createBody, response: { 201: breakpointReply } } },
    async (request, reply) => {
      const { body } = request;
      const created = await access.inOwningOrg(request, async (db, context) => {
        const environment = await findEnvironment(db, request.params.environmentId);
        if (environment === undefined) {
          return undefined;
        }
        access.requireCan(context, "debugger.breakpoint.create");
        const file = requireFile(body.file);
        await lockEnvironment(db, environment.id);
        const nowMs = access.now();
        if ((await countActive(db, { environmentId: environment.id, nowMs })) >= MAX_ACTIVE_BREAKPOINTS) {
          throw tooManyActive();
        }
        const row = await insertBreakpoint(db, {
          environment,
          fields: {
            file,
            line: body.line,
            service: body.service ?? null,
            labels: body.labels ?? {},
            limits: body.limits ?? {},
            hitLimit: body.hitLimit ?? DEFAULT_HIT_LIMIT,
            expiresAt: new Date(nowMs + (body.expiresInMs ?? DEFAULT_EXPIRES_IN_MS)),
          },
          createdBy: context.actor.userId,
          at: new Date(nowMs),
        });
        return { context, row, reply: await replyOf(access, { db, context, row, runtime }) };
      });
      await announce(access, {
        context: created.context,
        environmentId: created.row.environmentId,
        breakpointId: created.row.id,
      });
      return await reply.code(201).send(created.reply);
    },
  );
};

const addGetRoute = (app: HubApp, access: FeatureAccess, runtime: DebuggerRuntime): void => {
  app.get(
    "/breakpoints/:breakpointId",
    { schema: { params: breakpointParams, response: { 200: breakpointReply } } },
    async (request) =>
      await access.inOwningOrg(request, async (db, context) => {
        const row = await findBreakpoint(db, request.params.breakpointId);
        if (row === undefined) {
          return undefined;
        }
        access.requireCan(context, "debugger.breakpoint.read");
        return await replyOf(access, { db, context, row, runtime });
      }),
  );
};

// Applies the change under the environment's lock, so the active cap holds against changes made at the same time
const changeLocked = async (
  access: FeatureAccess,
  change: {
    db: Transaction<unknown>;
    context: OrgContext;
    found: BreakpointRow;
    body: ChangeRequest;
    runtime: DebuggerRuntime;
  },
): Promise<{ reply: BreakpointReply; isChanged: boolean }> => {
  const { db, context, body, runtime } = change;
  const changes = changesOf(body);
  await lockEnvironment(db, change.found.environmentId);
  const row = await lockBreakpoint(db, change.found.id);
  if (row === undefined) {
    throw new HttpProblem("not-found");
  }
  const nowMs = access.now();
  const plan = planChange(fieldsOf(row), changes, nowMs);
  if (plan.kind === "empty") {
    throw nothingToChange();
  }
  if (body.revision !== undefined && body.revision !== row.revision) {
    const current = await replyOf(access, { db, context, row, runtime });
    throw new HttpProblem("conflict", {
      detail: `The breakpoint changed since revision ${String(body.revision)}`,
      current,
    });
  }
  if (plan.kind === "unchanged") {
    return { reply: await replyOf(access, { db, context, row, runtime }), isChanged: false };
  }
  if (
    plan.becomesActive &&
    (await countActive(db, { environmentId: row.environmentId, nowMs, exceptId: row.id })) >= MAX_ACTIVE_BREAKPOINTS
  ) {
    throw tooManyActive();
  }
  const updated = await updateBreakpoint(db, { breakpointId: row.id, fields: plan.next, at: new Date(nowMs) });
  return { reply: await replyOf(access, { db, context, row: updated, runtime }), isChanged: true };
};

const addChangeRoute = (app: HubApp, access: FeatureAccess, runtime: DebuggerRuntime): void => {
  app.patch(
    "/breakpoints/:breakpointId",
    { schema: { params: breakpointParams, body: changeBody, response: { 200: breakpointReply } } },
    async (request) => {
      const changed = await access.inOwningOrg(request, async (db, context) => {
        const found = await findBreakpoint(db, request.params.breakpointId);
        if (found === undefined) {
          return undefined;
        }
        access.requireCan(context, "debugger.breakpoint.update");
        return { context, ...(await changeLocked(access, { db, context, found, body: request.body, runtime })) };
      });
      if (changed.isChanged) {
        await announce(access, {
          context: changed.context,
          environmentId: changed.reply.environmentId,
          breakpointId: changed.reply.id,
        });
      }
      return changed.reply;
    },
  );
};

const addDeleteRoute = (app: HubApp, access: FeatureAccess): void => {
  app.delete("/breakpoints/:breakpointId", { schema: { params: breakpointParams } }, async (request, reply) => {
    const deleted = await access.inOwningOrg(request, async (db, context) => {
      if ((await findBreakpoint(db, request.params.breakpointId)) === undefined) {
        return undefined;
      }
      access.requireCan(context, "debugger.breakpoint.delete");
      const row = await deleteBreakpoint(db, request.params.breakpointId);
      return row === undefined ? undefined : { context, row };
    });
    await announce(access, {
      context: deleted.context,
      environmentId: deleted.row.environmentId,
      breakpointId: deleted.row.id,
    });
    return await reply.code(204).send();
  });
};

/**
 * The breakpoint routes of docs/api/hub/debugger.md#breakpoints, under `/api/v1/debugger`. Only an organization that
 * holds the id may answer 403, 409 or a 400 about the body; any other answers 404.
 */
export const addBreakpointRoutes = (app: HubApp, access: FeatureAccess, runtime: DebuggerRuntime): void => {
  addListRoute(app, access, runtime);
  addCreateRoute(app, access, runtime);
  addGetRoute(app, access, runtime);
  addChangeRoute(app, access, runtime);
  addDeleteRoute(app, access);
};
