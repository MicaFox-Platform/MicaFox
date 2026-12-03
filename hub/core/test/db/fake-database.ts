import { Kysely, PostgresAdapter, PostgresIntrospector, PostgresQueryCompiler } from "kysely";
import type { CompiledQuery, Driver, QueryResult } from "kysely";

import type { Transact } from "../../src/server/db/writer/index.js";

/** A statement a fake database ran. */
export interface RanStatement {
  sql: string;
  parameters: readonly unknown[];
}

/** What a test decides about each statement: nothing, a failure by throwing, or a wait by not returning. */
export type Interceptor = (statement: RanStatement) => Promise<void> | void;

/** A database that runs nothing but remembers it, and fails or stalls statements when a test says so. */
export interface FakeDatabase {
  transact: Transact;
  /** The transactions that committed, each with its statements in order. */
  commits: RanStatement[][];
  /** Replaces what happens before each statement; `undefined` lets them all run. */
  intercept: (interceptor: Interceptor | undefined) => void;
}

/** An error as Postgres raises it, with a SQLSTATE. */
export const failingWith = (code: string): Error => Object.assign(new Error(`SQLSTATE ${code}`), { code });

const done = async (): Promise<void> => {
  await Promise.resolve();
};

interface Recording {
  commits: RanStatement[][];
  /** The statements of the transaction that is open. */
  open: RanStatement[];
  interceptor: Interceptor | undefined;
}

const createDriver = (recording: Recording): Driver => ({
  init: done,
  acquireConnection: async () =>
    await Promise.resolve({
      executeQuery: async <R>(query: CompiledQuery): Promise<QueryResult<R>> => {
        const statement: RanStatement = { sql: query.sql, parameters: query.parameters };
        await recording.interceptor?.(statement);
        recording.open.push(statement);
        return { rows: [] };
      },
      async *streamQuery() {
        await done();
        yield { rows: [] };
      },
    }),
  beginTransaction: async () => {
    recording.open = [];
    await done();
  },
  commitTransaction: async () => {
    recording.commits.push(recording.open);
    await done();
  },
  rollbackTransaction: done,
  releaseConnection: done,
  destroy: done,
});

export const createFakeDatabase = (): FakeDatabase => {
  const recording: Recording = { commits: [], open: [], interceptor: undefined };
  const kysely = new Kysely<unknown>({
    dialect: {
      createAdapter: () => new PostgresAdapter(),
      createDriver: () => createDriver(recording),
      createIntrospector: (db) => new PostgresIntrospector(db),
      createQueryCompiler: () => new PostgresQueryCompiler(),
    },
  });
  return {
    commits: recording.commits,
    transact: async (run) => {
      await kysely.transaction().execute(run);
    },
    intercept: (next) => {
      recording.interceptor = next;
    },
  };
};
