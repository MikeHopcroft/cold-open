import pg from 'pg';
import { Timings } from './timings.ts';

/**
 * The connection to Postgres, and the tables.
 *
 * Trees, and the lists in a version, are JSON kept as text, because their exact
 * bytes are hashed. Cast them to jsonb to query them.
 */

/** Each change runs once, in order. Never edit one that has been released: add another. */
const changes: readonly string[] = [`
  create table person (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    created_at timestamptz not null default now()
  );
  create table project (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    created_at timestamptz not null default now()
  );
  create table member (
    project uuid not null references project,
    person uuid not null references person,
    role text not null check (role in ('owner', 'member')),
    primary key (project, person)
  );

  -- Every distinct text and tree in a project's versions, by the SHA-256 of its bytes.
  create table content (
    project uuid not null references project,
    hash text not null,
    body bytea not null,
    primary key (project, hash)
  );
  create table draft (
    id uuid primary key default gen_random_uuid(),
    project uuid not null references project,
    name text not null,
    created_at timestamptz not null default now(),
    tree text not null,
    revision integer not null default 1,
    annotation_revision integer not null default 1,
    -- The latest version. Null only while the draft is being created.
    head uuid,
    -- The Yjs state of every folded edit.
    snapshot bytea
  );
  -- An author is null when the service did it by itself.
  create table version (
    id uuid primary key,
    project uuid not null references project,
    draft uuid not null references draft,
    parents uuid[] not null,
    author uuid references person,
    reason text not null,
    -- Not now(), which is when the transaction began. It may have waited for another that began later.
    created_at timestamptz not null default clock_timestamp(),
    tree text not null,
    texts text not null,
    annotations text not null,
    foreign key (project, tree) references content
  );
  create index on version (draft, created_at);
  alter table draft add foreign key (head) references version;

  create table text_edit (
    id bigint generated always as identity primary key,
    draft uuid not null references draft,
    author uuid references person,
    saved_at timestamptz not null default now(),
    -- The first version that includes it.
    version uuid references version,
    folded boolean not null default false,
    -- In characters, when it was saved.
    added integer not null,
    deleted integer not null,
    data bytea not null,
    check (version is not null or not folded)
  );
  create index on text_edit (draft, id) where not folded;
  create index on text_edit (draft) where version is null;
  -- One row for each new revision of the tree. \`op\` is 'version' when a whole version was restored.
  create table structural_edit (
    draft uuid not null references draft,
    revision integer not null,
    request text not null,
    author uuid references person,
    made_at timestamptz not null default now(),
    op text not null,
    node uuid,
    primary key (draft, revision),
    unique (draft, request)
  );
  create table annotation (
    draft uuid not null references draft,
    id uuid not null,
    author uuid not null references person,
    text text not null,
    "start" text,
    "end" text,
    quote text not null,
    body text not null,
    resolved boolean not null default false,
    primary key (draft, id)
  );

  -- How long work took, in milliseconds: the middle, the slowest 5%, and the slowest.
  create table timing (
    id bigint generated always as identity primary key,
    work text not null,
    since timestamptz not null,
    count integer not null,
    median real not null,
    slow real not null,
    slowest real not null
  );
`];

/** Any number, as long as it is always the same. */
const migrationLock = 7_301_945;

/** What was asked for does not exist, so asking again would not help. */
export class NotFound extends Error {}

const idPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isId = (value: string): boolean => idPattern.test(value);

/**
 * Whether a failure may have been a lost connection or a busy database. Then the
 * work may even have been stored. Any other error would only happen again.
 */
export function mayPass(error: unknown): boolean {
  if (error instanceof NotFound) return false;
  return !(error instanceof pg.DatabaseError) || /^(08|40|53|55|57|58)/.test(error.code ?? '');
}

export type Queryable = Pick<pg.Pool, 'query'>;

export interface DatabaseOptions {
  /** Test hook called after each step; the crash tests kill the process here. */
  readonly afterStep?: (step: string) => void | Promise<void>;
}

export class Database {
  readonly timings: Timings;
  readonly #pool: pg.Pool;
  readonly #afterStep: (step: string) => void | Promise<void>;

  constructor(url: string, { afterStep = () => undefined }: DatabaseOptions = {}) {
    this.#pool = new pg.Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 2000, query_timeout: 5000 });
    // An idle connection that drops must not end the process; the next query reports the problem.
    this.#pool.on('error', () => undefined);
    this.#afterStep = afterStep;
    this.timings = new Timings(this.#pool);
  }

  /** For single statements. */
  get pool(): Queryable {
    return this.#pool;
  }

  async step(name: string): Promise<void> {
    await this.#afterStep(name);
  }

  /** Brings the tables up to date. Safe to run from several servers at once. */
  async migrate(): Promise<void> {
    await this.transaction(async (client) => {
      await client.query('select pg_advisory_xact_lock($1)', [migrationLock]);
      await client.query('create table if not exists schema_change (number integer primary key, made_at timestamptz not null default now())');
      const { rows: [row] } = await client.query<{ done: number }>('select count(*)::integer as done from schema_change');
      const { done } = row!;
      if (done > changes.length) throw new Error('This database was changed by a newer version of cold-open.');
      for (const [index, change] of changes.entries()) {
        if (index < done) continue;
        await client.query(change);
        await client.query('insert into schema_change (number) values ($1)', [index + 1]);
      }
    });
  }

  /** If it fails, it may have been committed even so, because the reply can be lost. */
  async transaction<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.#pool.connect();
    // The pool stops listening for errors while a client is in use, and an unheard one ends the process.
    const ignore = () => undefined;
    client.on('error', ignore);
    let failure: Error | undefined;
    try {
      await client.query('begin');
      const result = await work(client);
      await client.query('commit');
      return result;
    } catch (error) {
      failure = error as Error;
      throw error;
    } finally {
      client.off('error', ignore);
      // Closing the connection rolls back, whatever state it is in.
      client.release(failure);
    }
  }

  async close(): Promise<void> {
    await this.#pool.end();
  }
}
