import { createHash, randomUUID } from 'node:crypto';
import { diff } from '@codemirror/merge';
import pg from 'pg';
import * as Y from 'yjs';

/**
 * A draft in Postgres: its tree, its annotations, and its text as a Yjs
 * snapshot plus the edits saved since. Versions hold plain text, shared by hash.
 *
 * Typing only inserts rows and takes no lock on the draft. Everything else locks
 * the draft's row, so those operations run one at a time. The lock is "for no key
 * update" because the foreign key on text_edit makes each insert take a "key
 * share" lock, which a plain "for update" would block.
 */

/** Only what versions need: any object with a $text names a text. The rest is the core's. */
export type Tree = Readonly<Record<string, unknown>>;
export type Annotations = Readonly<Record<string, unknown>>;

export interface StoredEdit {
  readonly author: string;
  readonly savedAt: Date;
  readonly data: Uint8Array;
}

export interface LiveDraft {
  readonly tree: Tree;
  readonly revision: number;
  /** The snapshot, if any, and then the newer edits. */
  readonly updates: readonly Uint8Array[];
}

export interface Version {
  readonly id: string;
  readonly parents: readonly string[];
  readonly author: string;
  readonly createdAt: Date;
  readonly tree: Tree;
  readonly texts: ReadonlyMap<string, string>;
  readonly annotations: Annotations;
}

export interface StoreOptions {
  /** Test hook called after each step; the crash tests kill the process here. */
  readonly afterStep?: (step: string) => void | Promise<void>;
}

interface State {
  readonly tree: string;
  readonly revision: number;
  readonly head: string | null;
  readonly annotations: string;
  readonly document: Y.Doc;
  readonly edits: readonly string[];
}

const schema = `
  create table if not exists draft (
    id text primary key,
    tree text not null,
    revision integer not null default 1,
    annotations text not null default '{}',
    head uuid,
    snapshot bytea
  );
  create table if not exists text_edit (
    id bigint generated always as identity primary key,
    draft text not null references draft (id),
    author text not null,
    saved_at timestamptz not null default now(),
    covered boolean not null default false,
    data bytea not null
  );
  create index if not exists text_edit_draft on text_edit (draft, id);
  create table if not exists content (
    hash text primary key,
    body bytea not null
  );
  create table if not exists version (
    id uuid primary key,
    draft text not null references draft (id),
    parents uuid[] not null,
    author text not null,
    created_at timestamptz not null default now(),
    tree text not null references content (hash),
    texts text not null,
    annotations text not null
  );`;

function textIds(value: unknown, found = new Set<string>()): Set<string> {
  if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (key === '$text' && typeof item === 'string') found.add(item);
      else textIds(item, found);
    }
  }
  return found;
}

function hash(body: Buffer): string {
  return createHash('sha256').update(body).digest('hex');
}

function toDocument(updates: readonly Uint8Array[]): Y.Doc {
  const document = new Y.Doc();
  document.transact(() => updates.forEach((update) => Y.applyUpdate(document, update)));
  return document;
}

/** Changes a text to `wanted`, touching only what differs, so that cursors elsewhere in it stay put. */
function rewrite(text: Y.Text, wanted: string): void {
  // Backwards, so that earlier positions stay valid.
  for (const { fromA, toA, fromB, toB } of [...diff(text.toString(), wanted)].reverse()) {
    text.delete(fromA, toA - fromA);
    text.insert(fromA, wanted.slice(fromB, toB));
  }
}

export class DraftStore {
  readonly #pool: pg.Pool;
  readonly #afterStep: (step: string) => void | Promise<void>;

  constructor(url: string, options: StoreOptions = {}) {
    this.#pool = new pg.Pool({ connectionString: url, max: 5, connectionTimeoutMillis: 2000, query_timeout: 5000 });
    // An idle connection that drops must not end the process; the next query reports the problem.
    this.#pool.on('error', () => undefined);
    this.#afterStep = options.afterStep ?? (() => undefined);
  }

  async createTables(): Promise<void> {
    await this.#pool.query(schema);
  }

  async createDraft(draft: string, tree: Tree): Promise<void> {
    await this.#pool.query('insert into draft (id, tree) values ($1, $2)', [draft, JSON.stringify(tree)]);
  }

  /** Saves a text edit. Resolves only after it is committed. */
  async save(draft: string, author: string, data: Uint8Array): Promise<void> {
    await this.#afterStep('save:received');
    await this.#pool.query('insert into text_edit (draft, author, data) values ($1, $2, $3)', [draft, author, Buffer.from(data)]);
    await this.#afterStep('save:committed');
  }

  /** Saves a new tree with the text and annotations that belong with it. */
  async saveStructure(
    draft: string, author: string, change: { tree: Tree; annotations: Annotations; text?: Uint8Array },
  ): Promise<void> {
    await this.#transaction(async (client) => {
      await this.#lock(client, draft);
      if (change.text) {
        await client.query('insert into text_edit (draft, author, data) values ($1, $2, $3)', [draft, author, Buffer.from(change.text)]);
      }
      await client.query('update draft set tree = $2, annotations = $3, revision = revision + 1 where id = $1',
        [draft, JSON.stringify(change.tree), JSON.stringify(change.annotations)]);
    });
  }

  /** One statement, so that a fold cannot move edits into the snapshot between two reads. */
  async load(draft: string): Promise<LiveDraft> {
    const { rows } = await this.#pool.query<{ tree: string; revision: number; snapshot: Buffer | null; edits: Buffer[] }>(`
      select tree, revision, snapshot,
        array(select data from text_edit where draft = $1 order by id) as edits
      from draft where id = $1`, [draft]);
    const row = rows[0];
    if (!row) throw new Error(`No draft ${draft}.`);
    return {
      tree: JSON.parse(row.tree) as Tree, revision: row.revision,
      updates: [...(row.snapshot ? [row.snapshot] : []), ...row.edits].map((data) => new Uint8Array(data)),
    };
  }

  /** The edits that have not been folded. */
  async edits(draft: string): Promise<StoredEdit[]> {
    const { rows } = await this.#pool.query<{ author: string; saved_at: Date; data: Buffer }>(
      'select author, saved_at, data from text_edit where draft = $1 order by id', [draft]);
    return rows.map((row) => ({ author: row.author, savedAt: row.saved_at, data: new Uint8Array(row.data) }));
  }

  /** Records everything stored so far. Returns the current version if nothing has changed since. */
  async createVersion(draft: string, author: string): Promise<string> {
    const id = await this.#transaction(async (client) => {
      const state = await this.#lock(client, draft);
      return this.#writeVersion(client, draft, author, state);
    });
    await this.#afterStep('version:committed');
    return id;
  }

  async loadVersion(id: string): Promise<Version> {
    return this.#readVersion(this.#pool, id);
  }

  async versions(draft: string): Promise<string[]> {
    const { rows } = await this.#pool.query<{ id: string }>('select id from version where draft = $1 order by created_at', [draft]);
    return rows.map((row) => row.id);
  }

  /**
   * Changes the live draft back to a version, as a new edit. The state it
   * replaces becomes a version in the same transaction, so whatever was stored
   * before is in history and whatever is stored after survives. Returns the edit
   * for connected clients.
   */
  async restore(draft: string, version: string, author: string): Promise<Uint8Array> {
    const update = await this.#transaction(async (client) => {
      const state = await this.#lock(client, draft);
      const target = await this.#readVersion(client, version);
      await this.#writeVersion(client, draft, author, state);
      const { document } = state;
      const start = Y.encodeStateVector(document);
      document.transact(() => target.texts.forEach((text, id) => rewrite(document.getText(id), text)));
      const edit = Y.encodeStateAsUpdate(document, start);
      await client.query('insert into text_edit (draft, author, data) values ($1, $2, $3)', [draft, author, Buffer.from(edit)]);
      await this.#afterStep('restore:edited');
      await client.query('update draft set tree = $2, annotations = $3, revision = revision + 1 where id = $1',
        [draft, JSON.stringify(target.tree), JSON.stringify(target.annotations)]);
      await this.#afterStep('restore:tree');
      return edit;
    });
    await this.#afterStep('restore:committed');
    return update;
  }

  /**
   * Combines the edits that a version covers into the snapshot. It deletes exactly
   * the rows it read: rows can commit out of order, so deleting a range of IDs
   * could remove an edit that it never saw.
   *
   * An edit can be stored before one it depends on, if a crash lost the earlier
   * one on its way here. It stays invisible until the client sends the earlier one
   * again, and Yjs keeps it in the snapshot until then.
   */
  async fold(draft: string): Promise<number> {
    const count = await this.#transaction(async (client) => {
      const { rows: [row] } = await client.query<{ snapshot: Buffer | null }>(
        'select snapshot from draft where id = $1 for no key update', [draft]);
      await this.#afterStep('fold:locked');
      const { rows } = await client.query<{ id: string; data: Buffer }>(
        'select id, data from text_edit where draft = $1 and covered order by id', [draft]);
      if (!rows.length) return 0;
      const document = toDocument([...(row?.snapshot ? [row.snapshot] : []), ...rows.map((edit) => edit.data)]);
      await client.query('update draft set snapshot = $2 where id = $1', [draft, Buffer.from(Y.encodeStateAsUpdate(document))]);
      await this.#afterStep('fold:snapshot');
      await client.query('delete from text_edit where id = any($1::bigint[])', [rows.map((edit) => edit.id)]);
      await this.#afterStep('fold:deleted');
      return rows.length;
    });
    await this.#afterStep('fold:committed');
    return count;
  }

  async close(): Promise<void> {
    await this.#pool.end();
  }

  /** Locks the draft and reads all of it. Text edits may still arrive, but nothing else can change. */
  async #lock(client: pg.PoolClient, draft: string): Promise<State> {
    const { rows: [row] } = await client.query<{ tree: string; revision: number; head: string | null; annotations: string; snapshot: Buffer | null }>(
      'select tree, revision, head, annotations, snapshot from draft where id = $1 for no key update', [draft]);
    if (!row) throw new Error(`No draft ${draft}.`);
    await this.#afterStep('state:locked');
    const { rows: edits } = await client.query<{ id: string; data: Buffer }>(
      'select id, data from text_edit where draft = $1 order by id', [draft]);
    return {
      ...row, edits: edits.map((edit) => edit.id),
      document: toDocument([...(row.snapshot ? [row.snapshot] : []), ...edits.map((edit) => edit.data)]),
    };
  }

  async #writeVersion(client: pg.PoolClient, draft: string, author: string, state: State): Promise<string> {
    const bodies = new Map<string, Buffer>();
    const keep = (text: string): string => {
      const body = Buffer.from(text, 'utf8');
      const key = hash(body);
      bodies.set(key, body);
      return key;
    };
    const tree = keep(state.tree);
    const texts = JSON.stringify([...textIds(JSON.parse(state.tree))].sort().map((id) => [id, keep(state.document.getText(id).toString())]));

    const { rows: [head] } = await client.query<{ tree: string; texts: string; annotations: string }>(
      'select tree, texts, annotations from version where id = $1', [state.head]);
    let id = state.head;
    if (!id || head?.tree !== tree || head.texts !== texts || head.annotations !== state.annotations) {
      id = randomUUID();
      // Sorted, so that two drafts writing the same texts cannot deadlock.
      const sorted = [...bodies].sort(([a], [b]) => (a < b ? -1 : 1));
      await client.query('insert into content (hash, body) select * from unnest($1::text[], $2::bytea[]) on conflict do nothing',
        [sorted.map(([key]) => key), sorted.map(([, body]) => body)]);
      await this.#afterStep('version:content');
      await client.query('insert into version (id, draft, parents, author, tree, texts, annotations) values ($1, $2, $3, $4, $5, $6, $7)',
        [id, draft, state.head ? [state.head] : [], author, tree, texts, state.annotations]);
      await client.query('update draft set head = $2 where id = $1', [draft, id]);
      await this.#afterStep('version:written');
    }
    await client.query('update text_edit set covered = true where id = any($1::bigint[]) and not covered', [state.edits]);
    await this.#afterStep('version:covered');
    return id;
  }

  async #readVersion(client: Pick<pg.Pool, 'query'>, id: string): Promise<Version> {
    const { rows: [row] } = await client.query<{ parents: string[]; author: string; created_at: Date; tree: string; texts: string; annotations: string }>(
      'select parents, author, created_at, tree, texts, annotations from version where id = $1', [id]);
    if (!row) throw new Error(`No version ${id}.`);
    const texts = JSON.parse(row.texts) as [string, string][];
    const { rows } = await client.query<{ hash: string; body: Buffer }>(
      'select hash, body from content where hash = any($1)', [[row.tree, ...texts.map(([, key]) => key)]]);
    const bodies = new Map(rows.map(({ hash: key, body }) => [key, body.toString('utf8')]));
    const body = (key: string): string => {
      const text = bodies.get(key);
      if (text === undefined) throw new Error(`Version ${id} refers to missing content ${key}.`);
      return text;
    };
    return {
      id, parents: row.parents, author: row.author, createdAt: row.created_at,
      tree: JSON.parse(body(row.tree)) as Tree,
      texts: new Map(texts.map(([text, key]) => [text, body(key)])),
      annotations: JSON.parse(row.annotations) as Annotations,
    };
  }

  async #transaction<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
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
}
