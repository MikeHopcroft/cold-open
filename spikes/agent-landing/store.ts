import { createHash, randomUUID } from 'node:crypto';
import { diff } from '@codemirror/merge';
import pg from 'pg';
import * as Y from 'yjs';
import { merge, treeChanges } from '../../core/merge.ts';
import type { Conflict, Merged, PlacedAnnotation, Snapshot } from '../../core/merge.ts';
import { textsWithin } from '../../core/project.ts';
import { anchorAt, locate } from './anchors.ts';
import type { Annotation, AnnotationChange } from './annotations.ts';
import { describeDeleted } from './structure.ts';
import type { Decision, Deleted, DeletedItem, LogEntry, Outcome, Place, Request, Situation } from './structure.ts';
import { assertValidDraft, nodesWithin } from './tree.ts';
import type { Tree } from './tree.ts';

/**
 * A draft in Postgres: its tree, its annotations, and its text as a Yjs
 * snapshot plus the edits saved since. Versions hold plain text, shared by hash.
 *
 * Typing only inserts rows and takes no lock on the draft. Everything else locks
 * the draft's row, so those operations run one at a time. The lock is "for no key
 * update" because the foreign key on text_edit makes each insert take a "key
 * share" lock, which a plain "for update" would block.
 */

export interface StoredEdit {
  readonly author: string;
  readonly savedAt: Date;
  readonly data: Uint8Array;
}

export interface LiveDraft {
  readonly tree: Tree;
  readonly revision: number;
  readonly annotations: readonly Annotation[];
  readonly annotationRevision: number;
  readonly deleted: readonly DeletedItem[];
  /** The snapshot, if any, and then the newer edits. */
  readonly updates: readonly Uint8Array[];
}

export interface Version extends Snapshot {
  readonly id: string;
  readonly parents: readonly string[];
  readonly author: string;
  readonly createdAt: Date;
}

/**
 * An agent's run. It stays `running` until its work lands, and only a running one
 * can land. `answered` means that there was nothing to land.
 */
export type RunStatus = 'running' | 'landed' | 'answered' | 'stopped' | 'failed';

/** What happened when an agent's work landed, or was undone. */
export interface Landing {
  readonly request: string;
  /** The versions just before and after. */
  readonly before: string;
  readonly after: string;
  readonly conflicts: readonly Conflict[];
  /** Texts that both sides changed. */
  readonly combined: readonly string[];
}

export interface LandRequest {
  /** The same for every attempt, so that work lands only once. */
  readonly id: string;
  /** The version that holds the agent's result. Its parent is the version that the agent started from. */
  readonly work: string;
  readonly author: string;
  /** The run that made it, if any. The work lands only if the run has not been stopped. */
  readonly run?: string;
}

export interface StoreOptions {
  /** Test hook called after each step; the crash tests kill the process here. */
  readonly afterStep?: (step: string) => void | Promise<void>;
}

/** This can never be done, so trying again would not help. */
export class Unlandable extends Error {}

/**
 * Whether a failure may have been a lost connection or a busy database. Then the
 * work may even have been stored. Any other error would only happen again.
 */
export function mayPass(error: unknown): boolean {
  if (error instanceof Unlandable) return false;
  return !(error instanceof pg.DatabaseError) || /^(08|40|53|55|57|58)/.test(error.code ?? '');
}

export interface UndoRequest {
  /** The same for every attempt. */
  readonly id: string;
  /** The landing to undo. */
  readonly landing: string;
  readonly author: string;
  /** Undo only what it did to this text. */
  readonly text?: string;
  /** Bring back what was undone. */
  readonly redo?: boolean;
}

export interface ChoiceRequest {
  /** The same for every attempt. */
  readonly id: string;
  readonly author: string;
  /** The landing that reported the conflict, and the text whose words to replace. */
  readonly landing: string;
  readonly text: string;
}

export interface LandResult {
  readonly landing: Landing;
  /** The new state, if this call changed anything. */
  readonly changed?: Omit<LiveDraft, 'updates'> & { readonly text: Uint8Array };
}

interface State {
  readonly tree: string;
  readonly revision: number;
  readonly head: string | null;
  readonly annotations: readonly Annotation[];
  readonly document: Y.Doc;
  readonly edits: readonly string[];
}

const schema = `
  create table if not exists draft (
    id text primary key,
    tree text not null,
    revision integer not null default 1,
    annotation_revision integer not null default 1,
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
  );
  create table if not exists structural_edit (
    draft text not null references draft (id),
    revision integer not null,
    request text not null,
    author text not null,
    made_at timestamptz not null default now(),
    op text not null,
    node text,
    primary key (draft, revision),
    unique (draft, request)
  );
  create table if not exists annotation (
    draft text not null references draft (id),
    id text not null,
    author text not null,
    text text not null,
    "start" text,
    "end" text,
    quote text not null,
    body text not null,
    resolved boolean not null default false,
    primary key (draft, id)
  );
  create table if not exists deleted_node (
    draft text not null references draft (id),
    node text not null,
    subtree text not null,
    place text not null,
    author text not null,
    deleted_at timestamptz not null default now(),
    primary key (draft, node)
  );
  create table if not exists run (
    id text primary key,
    draft text not null references draft (id),
    author text not null,
    request text not null,
    base uuid not null references version (id),
    status text not null default 'running',
    answer text,
    started_at timestamptz not null default now(),
    ended_at timestamptz
  );
  create table if not exists landing (
    draft text not null references draft (id),
    request text not null,
    author text not null,
    work uuid references version (id),
    undoes text,
    redo boolean not null default false,
    only_text text,
    before uuid not null references version (id),
    after uuid not null references version (id),
    conflicts text not null,
    combined text not null,
    landed_at timestamptz not null default now(),
    primary key (draft, request)
  );`;

function hash(body: Buffer): string {
  return createHash('sha256').update(body).digest('hex');
}

/** A state as a version records it. */
function snapshotOf(state: State): Snapshot {
  const tree = JSON.parse(state.tree) as Tree;
  const ids = textsWithin(tree);
  const annotations = state.annotations.filter(({ text }) => ids.has(text)).map(({ start, end, ...annotation }): PlacedAnnotation =>
    ({ ...annotation, range: locate(state.document, { text: annotation.text, start, end }) }));
  annotations.forEach(({ body }) => ids.add(body));
  return { tree, annotations, texts: new Map([...ids].sort().map((id) => [id, state.document.getText(id).toString()])) };
}

/** A version's row, and the contents that it refers to by hash. */
function describeVersion({ texts, annotations }: Snapshot, tree: string) {
  const bodies = new Map<string, Buffer>();
  const keep = (text: string): string => {
    const body = Buffer.from(text, 'utf8');
    const key = hash(body);
    bodies.set(key, body);
    return key;
  };
  return {
    bodies, tree: keep(tree), annotations: JSON.stringify(annotations),
    texts: JSON.stringify([...texts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([id, text]) => [id, keep(text)])),
  };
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

/** An edit that fills texts nobody has used yet. */
function newTexts(texts: ReadonlyMap<string, string>): Uint8Array {
  const document = new Y.Doc();
  document.transact(() => texts.forEach((text, id) => document.getText(id).insert(0, text)));
  return Y.encodeStateAsUpdate(document);
}

export interface TreeChange {
  readonly outcome: Outcome;
  /** The new state, if this call changed anything. */
  readonly changed?: { readonly tree: Tree; readonly revision: number; readonly deleted: readonly DeletedItem[]; readonly text?: Uint8Array };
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

  async createDraft(draft: string, tree: Tree, texts: ReadonlyMap<string, string> = new Map()): Promise<void> {
    await this.#pool.query('insert into draft (id, tree, snapshot) values ($1, $2, $3)',
      [draft, JSON.stringify(tree), texts.size ? Buffer.from(newTexts(texts)) : null]);
  }

  /** Saves a text edit. Resolves only after it is committed. */
  async save(draft: string, author: string, data: Uint8Array): Promise<void> {
    await this.#afterStep('save:received');
    await this.#pool.query('insert into text_edit (draft, author, data) values ($1, $2, $3)', [draft, author, Buffer.from(data)]);
    await this.#afterStep('save:committed');
  }

  /**
   * Makes one structural edit, if `decide` allows it. Repeating a request that was
   * done returns the first outcome and changes nothing.
   */
  async changeTree(
    draft: string, author: string, request: Request,
    decide: (situation: Omit<Situation, 'typing'>) => Decision,
  ): Promise<TreeChange> {
    const result = await this.#transaction(async (client): Promise<TreeChange> => {
      const { rows: [row] } = await client.query<{ tree: string; revision: number }>(
        'select tree, revision from draft where id = $1 for no key update', [draft]);
      if (!row) throw new Error(`No draft ${draft}.`);
      await this.#afterStep('change:locked');
      const { rows: [earlier] } = await client.query<{ revision: number; node: string }>(
        'select revision, node from structural_edit where draft = $1 and request = $2', [draft, request.id]);
      if (earlier) return { outcome: { done: true, ...earlier } };

      const { rows: since } = await client.query<LogEntry>(
        'select revision, author, op, node from structural_edit where draft = $1 and revision > $2 order by revision', [draft, request.seen]);
      const { rows: deleted } = await client.query<{ node: string; subtree: string; place: string; author: string }>(
        'select node, subtree, place, author from deleted_node where draft = $1 order by deleted_at', [draft]);
      const decision = decide({
        tree: JSON.parse(row.tree) as Tree, since,
        deleted: deleted.map((item) => ({
          ...item, subtree: JSON.parse(item.subtree) as Deleted['subtree'], place: JSON.parse(item.place) as Place,
        })),
      });
      if ('refusal' in decision) return { outcome: { done: false, refusal: decision.refusal } };
      const { node, tree, texts, removed } = decision;
      if (!tree) return { outcome: { done: true, revision: row.revision, node } };

      if (removed) {
        // Deleting is a risky change, so the state before it becomes a version.
        await this.#writeVersion(client, draft, author, await this.#lock(client, draft));
        await client.query(`
          insert into deleted_node (draft, node, subtree, place, author) values ($1, $2, $3, $4, $5)
          on conflict (draft, node) do update set subtree = $3, place = $4, author = $5, deleted_at = now()`,
          [draft, node, JSON.stringify(removed.subtree), JSON.stringify(removed.place), author]);
      }
      if (request.change.op === 'restore') await client.query('delete from deleted_node where draft = $1 and node = $2', [draft, node]);
      const text = texts?.size ? newTexts(texts) : undefined;
      if (text) await client.query('insert into text_edit (draft, author, data) values ($1, $2, $3)', [draft, author, Buffer.from(text)]);
      await this.#afterStep('change:text');
      const revision = row.revision + 1;
      const left = deleted.filter((item) => item.node !== node).map((item) => describeDeleted({ ...item, subtree: JSON.parse(item.subtree) as Deleted['subtree'] }));
      await client.query('update draft set tree = $2, revision = $3 where id = $1', [draft, JSON.stringify(tree), revision]);
      await this.#afterStep('change:tree');
      await this.#log(client, draft, { revision, author, op: request.change.op, node }, request.id);
      await this.#afterStep('change:logged');
      return { outcome: { done: true, revision, node }, changed: {
        tree, revision, deleted: removed ? [...left, describeDeleted({ ...removed, author })] : left, ...(text ? { text } : {}),
      } };
    });
    await this.#afterStep('change:committed');
    return result;
  }

  /**
   * Adds or changes an annotation. Doing the same change twice has the same result,
   * so it can be repeated safely. Returns undefined if there is no such annotation.
   */
  async changeAnnotation(
    draft: string, author: string, change: AnnotationChange, quote = '',
  ): Promise<{ readonly annotations: readonly Annotation[]; readonly annotationRevision: number; readonly text?: Uint8Array } | undefined> {
    const result = await this.#transaction(async (client) => {
      await client.query('select from draft where id = $1 for no key update', [draft]);
      let text: Uint8Array | undefined;
      let count: number | null = 1;
      if (change.op === 'annotate') {
        const body = `note-${change.id}`;
        const { text: target, start, end } = change.anchor;
        const { rowCount } = await client.query(`
          insert into annotation (draft, id, author, text, "start", "end", quote, body) values ($1, $2, $3, $4, $5, $6, $7, $8)
          on conflict do nothing`, [draft, change.id, author, target, start, end, quote, body]);
        if (rowCount) {
          text = newTexts(new Map([[body, change.note]]));
          await client.query('insert into text_edit (draft, author, data) values ($1, $2, $3)', [draft, author, Buffer.from(text)]);
        }
      } else if (change.op === 'attach') {
        // Some may have been removed meanwhile, which is not a problem.
        for (const [id, { text: target, start, end }] of Object.entries(change.anchors)) {
          await client.query('update annotation set text = $3, "start" = $4, "end" = $5 where draft = $1 and id = $2', [draft, id, target, start, end]);
        }
      } else if (change.op === 'resolve') {
        ({ rowCount: count } = await client.query('update annotation set resolved = $3 where draft = $1 and id = $2', [draft, change.id, change.resolved]));
      } else {
        await client.query('delete from annotation where draft = $1 and id = $2', [draft, change.id]);
      }
      if (!count) return undefined;
      const { rows: [row] } = await client.query<{ annotation_revision: number }>(
        'update draft set annotation_revision = annotation_revision + 1 where id = $1 returning annotation_revision', [draft]);
      return { annotations: await this.#annotations(client, draft), annotationRevision: row!.annotation_revision, ...(text ? { text } : {}) };
    });
    await this.#afterStep('annotation:committed');
    return result;
  }

  async deleted(draft: string): Promise<string[]> {
    const { rows } = await this.#pool.query<{ node: string }>('select node from deleted_node where draft = $1 order by deleted_at', [draft]);
    return rows.map((row) => row.node);
  }

  /** One statement, so that a fold cannot move edits into the snapshot between two reads. */
  async load(draft: string): Promise<LiveDraft> {
    const { rows } = await this.#pool.query<{
      tree: string; revision: number; annotation_revision: number; annotations: Annotation[];
      deleted: { node: string; author: string; subtree: string }[]; snapshot: Buffer | null; edits: Buffer[];
    }>(`
      select tree, revision, annotation_revision, snapshot,
        array(select data from text_edit where draft = $1 order by id) as edits,
        (select coalesce(json_agg(to_jsonb(a) - 'draft' order by id), '[]') from annotation a where draft = $1) as annotations,
        (select coalesce(json_agg(json_build_object('node', node, 'author', author, 'subtree', subtree) order by deleted_at), '[]')
          from deleted_node where draft = $1) as deleted
      from draft where id = $1`, [draft]);
    const row = rows[0];
    if (!row) throw new Error(`No draft ${draft}.`);
    return {
      tree: JSON.parse(row.tree) as Tree, revision: row.revision,
      annotations: row.annotations, annotationRevision: row.annotation_revision,
      deleted: row.deleted.map((item) => describeDeleted({ ...item, subtree: JSON.parse(item.subtree) as Deleted['subtree'] })),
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
      await client.query('update draft set tree = $2, revision = revision + 1 where id = $1', [draft, JSON.stringify(target.tree)]);
      // The text is now the version's, so its offsets are exact. Annotations on deleted
      // scenes are not in the version, and stay for when a scene is restored.
      await this.#replaceAnnotations(client, draft, target.annotations.map(({ range, ...annotation }) => ({
        ...annotation, ...(range ? anchorAt(document, annotation.text, range) : { start: null, end: null }),
      })), (annotation) => target.texts.has(annotation.text), state.annotations);
      await this.#log(client, draft, { revision: state.revision + 1, author, op: 'version', node: null }, randomUUID());
      await this.#afterStep('restore:tree');
      return edit;
    });
    await this.#afterStep('restore:committed');
    return update;
  }

  /** Starts a run from the draft as it is now, and returns the version that it starts from. */
  async startRun(draft: string, { id, author, request }: { id: string; author: string; request: string }): Promise<string> {
    const base = await this.createVersion(draft, author);
    await this.#pool.query('insert into run (id, draft, author, request, base) values ($1, $2, $3, $4, $5)', [id, draft, author, request, base]);
    return base;
  }

  /** Ends a run without landing anything. Returns false if it had already ended. */
  async endRun(id: string, status: 'answered' | 'stopped' | 'failed', answer?: string): Promise<boolean> {
    const { rowCount } = await this.#pool.query(
      `update run set status = $2, answer = $3, ended_at = now() where id = $1 and status = 'running'`, [id, status, answer ?? null]);
    return rowCount === 1;
  }

  async runStatus(id: string): Promise<RunStatus | undefined> {
    const { rows: [row] } = await this.#pool.query<{ status: RunStatus }>('select status from run where id = $1', [id]);
    return row?.status;
  }

  /** Keeps an agent's finished work, outside the draft's own history, until it lands. */
  async saveWork(draft: string, base: string, author: string, work: Snapshot): Promise<string> {
    return this.#transaction((client) => this.#insertVersion(client, draft, author, [base], work));
  }

  /**
   * Merges an agent's work into the draft, as one change. Everything happens in one
   * transaction, and repeating a request that was done changes nothing. People can
   * go on saving text meanwhile. That text is not part of the merge, but nothing
   * here removes it, because deleting in Yjs affects only the characters it has seen.
   */
  async land(draft: string, { id, work, author, run }: LandRequest): Promise<LandResult> {
    return this.#land(draft, { id, author, work, ...(run ? { run } : {}) }, async (client) => {
      const { rowCount } = await client.query('select from version where id = $1 and draft = $2 and cardinality(parents) = 1', [work, draft]);
      if (!rowCount) throw new Unlandable(`No work ${work} for this draft.`);
      const incoming = await this.#readVersion(client, work);
      return { base: await this.#readVersion(client, incoming.parents[0]!), incoming };
    });
  }

  /**
   * Undoes a landing, or what it did to one text, and keeps what has been written
   * since. It merges the version before the landing into the draft, as if someone
   * had started from the version after it. Redoing is the same the other way round.
   *
   * Both always use the first landing, so doing either twice changes nothing more,
   * except where a conflict has gone since.
   */
  async undo(draft: string, { id, landing, author, text, redo = false }: UndoRequest): Promise<LandResult> {
    return this.#land(draft, { id, author, undoes: landing, redo, ...(text ? { text } : {}) }, async (client) => {
      const { rows: [row] } = await client.query<{ before: string; after: string }>(
        'select before, after from landing where draft = $1 and request = $2', [draft, landing]);
      if (!row) throw new Unlandable(`No landing ${landing} in this draft.`);
      const [before, after] = [await this.#readVersion(client, row.before), await this.#readVersion(client, row.after)];
      const [base, incoming] = redo ? [before, after] : [after, before];
      if (!text) return { base, incoming };
      const words = incoming.texts.get(text);
      if (words === undefined || !base.texts.has(text)) throw new Unlandable('This text was added or deleted as a whole, so it cannot be undone alone.');
      const notes = new Map(incoming.annotations.map((note) => [note.id, note]));
      return { base, incoming: {
        ...base, texts: new Map(base.texts).set(text, words),
        annotations: base.annotations.map((note) => (note.text === text ? { ...note, range: (notes.get(note.id) ?? note).range } : note)),
      } };
    });
  }

  /**
   * Replaces the words that a landing or an undo kept in a text with the ones that
   * it did not use. Other conflicts need nothing like this, because an author can
   * delete or move a scene as usual.
   */
  async choose(draft: string, { id, author, landing, text }: ChoiceRequest): Promise<LandResult> {
    return this.#land(draft, { id, author }, async (client) => {
      const { rows: [row] } = await client.query<{ after: string; conflicts: string }>(
        'select after, conflicts from landing where draft = $1 and request = $2', [draft, landing]);
      const conflict = row && (JSON.parse(row.conflicts) as Conflict[]).find((each) => each.kind === 'text' && each.text === text);
      if (conflict?.kind !== 'text') throw new Unlandable('There is no such conflict.');
      const base = await this.#readVersion(client, row!.after);
      let words = base.texts.get(text)!;
      for (const { at, draft: kept, incoming } of [...conflict.parts].reverse()) words = words.slice(0, at) + incoming + words.slice(at + kept.length);
      return { base, incoming: { ...base, texts: new Map(base.texts).set(text, words) } };
    });
  }

  async #land(
    draft: string,
    { id: request, author, work, run, undoes, redo, text: only }:
      { id: string; author: string; work?: string; run?: string; undoes?: string; redo?: boolean; text?: string },
    choose: (client: pg.PoolClient) => Promise<{ base: Snapshot; incoming: Snapshot }>,
  ): Promise<LandResult> {
    const result = await this.#transaction(async (client): Promise<LandResult> => {
      const state = await this.#lock(client, draft);
      await this.#afterStep('land:locked');
      const { rows: [earlier] } = await client.query<{ before: string; after: string; conflicts: string; combined: string }>(
        'select before, after, conflicts, combined from landing where draft = $1 and request = $2', [draft, request]);
      if (earlier) {
        const { before, after } = earlier;
        return { landing: { request, before, after, conflicts: JSON.parse(earlier.conflicts) as Conflict[], combined: JSON.parse(earlier.combined) as string[] } };
      }
      if (run) {
        // Whoever changes the row first wins: this, or Stop.
        const { rowCount } = await client.query(`update run set status = 'landed', ended_at = now() where id = $1 and status = 'running'`, [run]);
        if (!rowCount) throw new Unlandable('This run was stopped.');
      }
      const { base, incoming } = await choose(client);
      const { document } = state;
      const now = snapshotOf(state);
      let merged: Merged;
      try {
        merged = merge(base, now, incoming);
        assertValidDraft(merged.tree, (text) => merged.texts.get(text)!);
      } catch (error) {
        throw new Unlandable('The work cannot be merged into a valid project.', { cause: error });
      }

      const before = await this.#writeVersion(client, draft, author, state);
      const start = Y.encodeStateVector(document);
      document.transact(() => {
        for (const [text, contents] of merged.texts) {
          const live = document.getText(text);
          // Backwards, so that earlier positions stay valid.
          for (const { from, to, insert } of [...merged.changes.get(text) ?? []].reverse()) {
            live.delete(from, to - from);
            live.insert(from, insert);
          }
          // A text that is new to the tree but already has words belonged to a deleted scene, where someone may have gone on writing.
          if (!now.texts.has(text) && !live.length) live.insert(0, contents);
        }
      });
      const text = Y.encodeStateAsUpdate(document, start);
      const { rows: [edit] } = await client.query<{ id: string }>(
        'insert into text_edit (draft, author, data) values ($1, $2, $3) returning id', [draft, author, Buffer.from(text)]);
      await this.#afterStep('land:text');

      let { revision } = state;
      for (const change of treeChanges(now.tree, merged.tree)) {
        await this.#log(client, draft, { revision: ++revision, author, op: change.op, node: change.node }, `${request}/${revision}`);
        if (change.op !== 'remove') continue;
        await client.query(`
          insert into deleted_node (draft, node, subtree, place, author) values ($1, $2, $3, $4, $5)
          on conflict (draft, node) do update set subtree = $3, place = $4, author = $5, deleted_at = now()`,
          [draft, change.node, JSON.stringify(change.subtree), JSON.stringify(change.place), author]);
      }
      const tree = JSON.stringify(merged.tree);
      await client.query('update draft set tree = $2, revision = $3 where id = $1', [draft, tree, revision]);
      await client.query('delete from deleted_node where draft = $1 and node = any($2)', [draft, [...nodesWithin(merged.tree)]]);
      await this.#afterStep('land:tree');

      const rows = new Map(state.annotations.map((annotation) => [annotation.id, annotation]));
      const annotations = merged.annotations.map(({ range, ...annotation }): Annotation => {
        const row = rows.get(annotation.id);
        const at = row && locate(document, row);
        // Positions that are still right are left alone, because someone may be typing next to them.
        const unchanged = row && (!now.texts.has(annotation.text) || (at?.from === range?.from && at?.to === range?.to));
        return { ...annotation, ...(unchanged ? { start: row.start, end: row.end }
          : range ? anchorAt(document, annotation.text, range) : { start: null, end: null }) };
      });
      const used = textsWithin(merged.tree);
      await this.#replaceAnnotations(client, draft, annotations, (annotation) => used.has(annotation.text), state.annotations);
      await this.#afterStep('land:notes');

      const landed: State = {
        ...state, tree, revision, head: before, annotations: await this.#annotations(client, draft), edits: [...state.edits, edit!.id],
      };
      const after = await this.#insertVersion(client, draft, author, [before, ...(work ? [work] : [])], snapshotOf(landed), tree);
      await client.query('update draft set head = $2 where id = $1', [draft, after]);
      await client.query('update text_edit set covered = true where id = $1', [edit!.id]);
      const { conflicts, combined } = merged;
      await client.query(`
        insert into landing (draft, request, author, work, undoes, redo, only_text, before, after, conflicts, combined)
        values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [draft, request, author, work ?? null, undoes ?? null, redo ?? false, only ?? null, before, after, JSON.stringify(conflicts), JSON.stringify(combined)]);
      await this.#afterStep('land:recorded');
      const { rows: [counts] } = await client.query<{ annotation_revision: number }>('select annotation_revision from draft where id = $1', [draft]);
      return {
        landing: { request, before, after, conflicts, combined },
        changed: {
          text, tree: merged.tree, revision, annotations: landed.annotations, annotationRevision: counts!.annotation_revision,
          deleted: await this.#deleted(client, draft),
        },
      };
    });
    await this.#afterStep('land:committed');
    return result;
  }

  async #deleted(client: pg.PoolClient, draft: string): Promise<DeletedItem[]> {
    const { rows } = await client.query<{ node: string; author: string; subtree: string }>(
      'select node, author, subtree from deleted_node where draft = $1 order by deleted_at', [draft]);
    return rows.map((row) => describeDeleted({ ...row, subtree: JSON.parse(row.subtree) as Deleted['subtree'] }));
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
    const { rows: [row] } = await client.query<{ tree: string; revision: number; head: string | null; snapshot: Buffer | null }>(
      'select tree, revision, head, snapshot from draft where id = $1 for no key update', [draft]);
    if (!row) throw new Error(`No draft ${draft}.`);
    await this.#afterStep('state:locked');
    const { rows: edits } = await client.query<{ id: string; data: Buffer }>(
      'select id, data from text_edit where draft = $1 order by id', [draft]);
    return {
      ...row, annotations: await this.#annotations(client, draft), edits: edits.map((edit) => edit.id),
      document: toDocument([...(row.snapshot ? [row.snapshot] : []), ...edits.map((edit) => edit.data)]),
    };
  }

  async #annotations(client: pg.PoolClient, draft: string): Promise<Annotation[]> {
    const { rows } = await client.query<Annotation>(
      'select id, author, text, "start", "end", quote, body, resolved from annotation where draft = $1 order by id', [draft]);
    return rows;
  }

  /** Replaces the annotations that `chosen` picks, and leaves the others. */
  async #replaceAnnotations(
    client: pg.PoolClient, draft: string, annotations: readonly Annotation[],
    chosen: (annotation: Annotation) => boolean, current: readonly Annotation[] = [],
  ): Promise<void> {
    const kept = current.filter((annotation) => !chosen(annotation)).map((annotation) => annotation.id);
    await client.query('delete from annotation where draft = $1 and id <> all($2)', [draft, kept]);
    for (const { id, author, text, start, end, quote, body, resolved } of annotations) {
      await client.query(`
        insert into annotation (draft, id, author, text, "start", "end", quote, body, resolved) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        on conflict (draft, id) do update set text = $4, "start" = $5, "end" = $6, quote = $7, resolved = $9`,
        [draft, id, author, text, start, end, quote, body, resolved]);
    }
    await client.query('update draft set annotation_revision = annotation_revision + 1 where id = $1', [draft]);
  }

  async #log(client: pg.PoolClient, draft: string, entry: LogEntry, request: string): Promise<void> {
    await client.query('insert into structural_edit (draft, revision, request, author, op, node) values ($1, $2, $3, $4, $5, $6)',
      [draft, entry.revision, request, entry.author, entry.op, entry.node]);
  }

  /** Records the current state, unless it is the same as the last version. */
  async #writeVersion(client: pg.PoolClient, draft: string, author: string, state: State): Promise<string> {
    const snapshot = snapshotOf(state);
    const { rows: [head] } = await client.query<{ tree: string; texts: string; annotations: string }>(
      'select tree, texts, annotations from version where id = $1', [state.head]);
    const { tree, texts, annotations } = describeVersion(snapshot, state.tree);
    let id = state.head;
    if (!id || head?.tree !== tree || head.texts !== texts || head.annotations !== annotations) {
      id = await this.#insertVersion(client, draft, author, state.head ? [state.head] : [], snapshot, state.tree);
      await client.query('update draft set head = $2 where id = $1', [draft, id]);
      await this.#afterStep('version:written');
    }
    await client.query('update text_edit set covered = true where id = any($1::bigint[]) and not covered', [state.edits]);
    await this.#afterStep('version:covered');
    return id;
  }

  async #insertVersion(
    client: pg.PoolClient, draft: string, author: string, parents: readonly string[], snapshot: Snapshot, written = JSON.stringify(snapshot.tree),
  ): Promise<string> {
    const id = randomUUID();
    const { tree, texts, annotations, bodies } = describeVersion(snapshot, written);
    // Sorted, so that two drafts writing the same texts cannot deadlock.
    const sorted = [...bodies].sort(([a], [b]) => (a < b ? -1 : 1));
    await client.query('insert into content (hash, body) select * from unnest($1::text[], $2::bytea[]) on conflict do nothing',
      [sorted.map(([key]) => key), sorted.map(([, body]) => body)]);
    await this.#afterStep('version:content');
    await client.query('insert into version (id, draft, parents, author, tree, texts, annotations) values ($1, $2, $3, $4, $5, $6, $7)',
      [id, draft, parents, author, tree, texts, annotations]);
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
      annotations: JSON.parse(row.annotations) as PlacedAnnotation[],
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
