import type { ColumnType, Generated } from "kysely";

import type { CaptureLimits } from "../../schema/index.js";

// A `jsonb` column: read as a value, written as JSON text, which is how the drivers take one
type Json<T> = ColumnType<T, string, string>;

/** `debugger_breakpoints` as Kysely sees it, with the columns in camelCase: `queries.ts` converts them. */
export interface BreakpointsTable {
  id: Generated<string>;
  orgId: string;
  projectId: string;
  environmentId: string;
  file: string;
  line: number;
  service: string | null;
  labels: Json<Record<string, string>>;
  limits: Json<CaptureLimits>;
  hitLimit: number;
  hits: Generated<number>;
  dropped: Generated<number>;
  expiresAt: Date;
  enabled: boolean;
  generation: number;
  placedGeneration: number;
  revision: number;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

/** `environments` as the routes need it: whether one of the organization exists, and its project. */
export interface EnvironmentsTable {
  id: string;
  orgId: string;
  projectId: string;
}

/** The tables of this folder, for `$extendTables`; `Record` since Kysely wants an index signature. */
export type BreakpointTables = Record<"debugger_breakpoints", BreakpointsTable> &
  Record<"environments", EnvironmentsTable>;
