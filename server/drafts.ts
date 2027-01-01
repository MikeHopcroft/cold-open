import type { PoolClient } from 'pg';
import * as Y from 'yjs';
import type { Tree } from '../core/merge.ts';
import type { Annotation } from '../live/anchors.ts';
import { NotFound } from './database.ts';
import type { Database } from './database.ts';
import type { EditSize } from './policy.ts';

/**
 * A live draft: its tree, its annotations, and its text as a Yjs snapshot plus the
 * edits saved since.
 *
 * Typing only inserts rows and takes no lock on the draft. Everything else locks
 * the draft's row, so those operations run one at a time. The lock is "for no key
 * update" because the foreign key on text_edit makes each insert take a "key
 * share" lock, which a plain "for update" would block.
 */

export interface LiveDraft {
  readonly tree: Tree;
  readonly revision: number;
  readonly annotations: readonly Annotation[];
  readonly annotationRevision: number;
  /** The snapshot, if any, and then the newer edits. */
  readonly updates: readonly Uint8Array[];
}

/** All of a draft, read while nothing but its text can change. */
export interface DraftState {
  readonly id: string;
  readonly project: string;
  /** As JSON. */
  readonly tree: string;
  readonly revision: number;
  /** The latest version, or null while the draft is being created. */
  readonly head: string | null;
  readonly annotations: readonly Annotation[];
  readonly document: Y.Doc;
  /** The edits that are in the document but in no version. */
  readonly unversioned: readonly string[];
}

export function toDocument(updates: readonly Uint8Array[]): Y.Doc {
  const document = new Y.Doc();
  document.transact(() => updates.forEach((update) => Y.applyUpdate(document, update)));
  return document;
}

export async function insertEdit(
  client: Pick<PoolClient, 'query'>, draft: string, author: string | null, data: Uint8Array, { added, deleted }: EditSize,
): Promise<void> {
  await client.query('insert into text_edit (draft, author, added, deleted, data) values ($1, $2, $3, $4, $5)',
    [draft, author, added, deleted, Buffer.from(data)]);
}

/** One statement, so that a fold cannot move edits into the snapshot between two reads. */
export async function loadDraft(database: Database, draft: string): Promise<LiveDraft> {
  await database.step('draft:loading');
  const { rows: [row] } = await database.timings.time('load', () => database.pool.query<{
    tree: string; revision: number; annotation_revision: number; annotations: Annotation[]; snapshot: Buffer | null; edits: Buffer[];
  }>(`
    select tree, revision, annotation_revision, snapshot,
      array(select data from text_edit where draft = $1 and not folded order by id) as edits,
      (select coalesce(json_agg(to_jsonb(a) - 'draft' order by id), '[]') from annotation a where draft = $1) as annotations
    from draft where id = $1`, [draft]));
  if (!row) throw new NotFound(`No draft ${draft}.`);
  return {
    tree: JSON.parse(row.tree) as Tree, revision: row.revision,
    annotations: row.annotations, annotationRevision: row.annotation_revision,
    updates: [...(row.snapshot ? [row.snapshot] : []), ...row.edits].map((data) => new Uint8Array(data)),
  };
}

/** Locks the draft and reads all of it. Text edits may still arrive, but nothing else can change. */
export async function lockDraft(database: Database, client: PoolClient, draft: string): Promise<DraftState> {
  const { rows: [row] } = await client.query<Pick<DraftState, 'project' | 'tree' | 'revision' | 'head'> & { snapshot: Buffer | null }>(
    'select project, tree, revision, head, snapshot from draft where id = $1 for no key update', [draft]);
  if (!row) throw new NotFound(`No draft ${draft}.`);
  await database.step('draft:locked');
  const { rows: annotations } = await client.query<Annotation>(
    'select id, author, text, "start", "end", quote, body, resolved from annotation where draft = $1 order by id', [draft]);
  const { rows: edits } = await client.query<{ id: string; included: boolean; data: Buffer }>(
    'select id, version is not null as included, data from text_edit where draft = $1 and not folded order by id', [draft]);
  const { snapshot, ...rest } = row;
  return {
    id: draft, ...rest, annotations,
    document: toDocument([...(snapshot ? [snapshot] : []), ...edits.map(({ data }) => data)]),
    unversioned: edits.filter(({ included }) => !included).map(({ id }) => id),
  };
}

/**
 * Combines the edits that a version includes into the snapshot, and marks them.
 * It marks exactly the rows it read: rows can commit out of order, so marking a
 * range of IDs could hide an edit that it never saw.
 *
 * The edits are kept, so the snapshot can always be built again. Nothing else
 * reads folded edits.
 *
 * An edit can be stored before one it depends on, if a crash lost the earlier
 * one on its way here. It stays invisible until the client sends the earlier one
 * again, and Yjs keeps it in the snapshot until then.
 */
export async function foldEdits(database: Database, draft: string): Promise<number> {
  const count = await database.timings.time('fold', () => database.transaction(async (client) => {
    const { rows: [row] } = await client.query<{ snapshot: Buffer | null }>('select snapshot from draft where id = $1 for no key update', [draft]);
    if (!row) throw new NotFound(`No draft ${draft}.`);
    await database.step('fold:locked');
    const { rows } = await client.query<{ id: string; data: Buffer }>(
      'select id, data from text_edit where draft = $1 and not folded and version is not null order by id', [draft]);
    if (!rows.length) return 0;
    const document = toDocument([...(row.snapshot ? [row.snapshot] : []), ...rows.map(({ data }) => data)]);
    await client.query('update draft set snapshot = $2 where id = $1', [draft, Buffer.from(Y.encodeStateAsUpdate(document))]);
    await database.step('fold:snapshot');
    await client.query('update text_edit set folded = true where id = any($1::bigint[])', [rows.map(({ id }) => id)]);
    await database.step('fold:marked');
    return rows.length;
  }));
  await database.step('fold:committed');
  return count;
}
