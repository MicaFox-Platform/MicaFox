import { addOrgPolicy } from "@micafox/hub-core";
import { sql } from "kysely";
import type { Kysely } from "kysely";

// The debugger's tables, each with `org_id` under row-level security: docs/architecture/hub/debugger.md#data
export const name = "0001-breakpoints-statuses-snapshots";

const createBreakpoints = async (db: Kysely<unknown>): Promise<void> => {
  // The composite key keeps a breakpoint's organization and project to its environment's, as for instances.
  // `created_by` keeps no key to `users`, a global table: a breakpoint outlives its creator's membership
  await sql`create table debugger_breakpoints (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null,
    project_id uuid not null,
    environment_id uuid not null,
    file text not null,
    line integer not null check (line >= 1),
    service text,
    labels jsonb not null default '{}',
    limits jsonb not null default '{}',
    hit_limit integer not null check (hit_limit between 1 and 1000),
    hits integer not null default 0,
    dropped integer not null default 0,
    expires_at timestamptz not null,
    enabled boolean not null default true,
    generation integer not null default 1,
    placed_generation integer not null default 1,
    revision integer not null default 1,
    created_by uuid not null,
    created_at timestamptz not null,
    updated_at timestamptz not null,
    unique (id, org_id),
    foreign key (environment_id, project_id, org_id)
      references environments (id, project_id, org_id) on delete cascade
  )`.execute(db);
  // The list, newest first, and the count of the active ones
  await sql`create index debugger_breakpoints_environment_id_created_at_idx
    on debugger_breakpoints (environment_id, created_at desc, id)`.execute(db);
  await addOrgPolicy(db, "debugger_breakpoints");
};

const createStatuses = async (db: Kysely<unknown>): Promise<void> => {
  // The composite key keeps a status's organization to its breakpoint's: foreign keys do not pass through RLS
  await sql`create table debugger_breakpoint_statuses (
    org_id uuid not null,
    breakpoint_id uuid not null,
    instance_id text not null,
    status text not null,
    message text,
    generation integer not null,
    updated_at timestamptz not null,
    primary key (breakpoint_id, instance_id),
    foreign key (breakpoint_id, org_id) references debugger_breakpoints (id, org_id) on delete cascade
  )`.execute(db);
  await addOrgPolicy(db, "debugger_breakpoint_statuses");
};

const createSnapshots = async (db: Kysely<unknown>): Promise<void> => {
  // Snapshots copy what they show of the breakpoint and the instance, and keep no key to either: they stay readable
  // after both are gone, until retention or the environment's cap deletes them
  await sql`create table debugger_snapshots (
    id uuid primary key default gen_random_uuid(),
    org_id uuid not null,
    project_id uuid not null,
    environment_id uuid not null,
    breakpoint_id uuid not null,
    file text not null,
    line integer not null,
    instance_id text not null,
    service text,
    labels jsonb not null default '{}',
    hostname text not null,
    "commit" text,
    time timestamptz not null,
    received_at timestamptz not null,
    truncated boolean not null default false,
    size_bytes integer not null,
    stack jsonb not null,
    variables jsonb not null,
    foreign key (environment_id, project_id, org_id)
      references environments (id, project_id, org_id) on delete cascade
  )`.execute(db);
  // The keyset of a breakpoint's list and of the environment's, newest received first
  await sql`create index debugger_snapshots_breakpoint_id_received_at_idx
    on debugger_snapshots (breakpoint_id, received_at desc, id)`.execute(db);
  await sql`create index debugger_snapshots_environment_id_received_at_idx
    on debugger_snapshots (environment_id, received_at desc, id)`.execute(db);
  await addOrgPolicy(db, "debugger_snapshots");
};

export const up = async (db: Kysely<unknown>): Promise<void> => {
  await createBreakpoints(db);
  await createStatuses(db);
  await createSnapshots(db);
};
