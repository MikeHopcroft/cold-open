import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import * as Y from 'yjs';
import type { PlacedAnnotation, Snapshot, Tree } from '../core/merge.ts';
import { textsWithin } from '../core/project.ts';
import { wordChanges } from '../core/textmerge.ts';
import { anchorAt, locate } from '../live/anchors.ts';
import type { Annotation } from '../live/anchors.ts';
import { NotFound } from './database.ts';
import type { Database } from './database.ts';
import { insertEdit, lockDraft } from './drafts.ts';
import type { DraftState } from './drafts.ts';

/**
 * Versions: fixed points in a draft's history. They hold plain text, because a CRDT
 * does not keep deleted text. Each distinct text or tree is stored once in a
 * project, and a version lists the hashes of those it uses.
 */

/** Why a version was saved. */
export type Reason =
  | 'created'
  /** Some time after the last edit. */
  | 'paused'
  /** People had been editing for some time without a pause. */
  | 'writing'
  /** Just before a large deletion. */
  | 'deleting'
  /** Just before a version was restored. */
  | 'restoring'
  /** To have something exact to export. */
  | 'exporting';

export interface VersionInfo {
  readonly id: string;
  readonly parents: readonly string[];
  /** Null if the service saved it by itself. */
  readonly author: string | null;
  readonly reason: Reason;
  readonly createdAt: Date;
}

export interface Version extends VersionInfo, Snapshot {}

/** Saves everything stored so far. Returns the latest version if nothing has changed since. */
export async function createVersion(database: Database, draft: string, author: string | null, reason: Reason): Promise<string> {
  const id = await database.timings.time('version', () => database.transaction(async (client) =>
    writeVersion(database, client, await lockDraft(database, client, draft), author, reason)));
  await database.step('version:committed');
  return id;
}

/** Saves a draft that is already locked. */
export async function writeVersion(
  database: Database, client: PoolClient, { id: draft, project, head, tree, unversioned, ...state }: DraftState, author: string | null, reason: Reason,
): Promise<string> {
  const contents = new Map<string, Buffer>();
  const keep = (text: string): string => {
    const body = Buffer.from(text, 'utf8');
    const hash = createHash('sha256').update(body).digest('hex');
    contents.set(hash, body);
    return hash;
  };
  const snapshot = snapshotOf({ tree, ...state });
  const row = {
    tree: keep(tree), annotations: JSON.stringify(snapshot.annotations),
    texts: JSON.stringify([...snapshot.texts].map(([text, words]) => [text, keep(words)])),
  };

  const { rowCount: unchanged } = await client.query(
    'select from version where id = $1 and tree = $2 and texts = $3 and annotations = $4', [head, row.tree, row.texts, row.annotations]);
  let id = head;
  if (!unchanged || !id) {
    id = randomUUID();
    // Sorted, so that two drafts writing the same texts cannot deadlock.
    const sorted = [...contents].sort(([a], [b]) => (a < b ? -1 : 1));
    await client.query('insert into content (project, hash, body) select $1, * from unnest($2::text[], $3::bytea[]) on conflict do nothing',
      [project, sorted.map(([hash]) => hash), sorted.map(([, body]) => body)]);
    await database.step('version:content');
    await client.query(`
      insert into version (id, project, draft, parents, author, reason, tree, texts, annotations) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [id, project, draft, head ? [head] : [], author, reason, row.tree, row.texts, row.annotations]);
    await client.query('update draft set head = $2 where id = $1', [draft, id]);
    await database.step('version:written');
  }
  await client.query('update text_edit set version = $2 where id = any($1::bigint[])', [unversioned, id]);
  await database.step('version:included');
  return id;
}

/** What a version records of a draft. Text and annotations that the tree no longer uses are left out. */
function snapshotOf({ tree: json, annotations: live, document }: Pick<DraftState, 'tree' | 'annotations' | 'document'>): Snapshot {
  const tree = JSON.parse(json) as Tree;
  const ids = textsWithin(tree);
  const annotations = live.filter(({ text }) => ids.has(text)).map(({ id, author, text, start, end, quote, body, resolved }): PlacedAnnotation =>
    ({ id, author, text, range: locate(document, { text, start, end }), quote, body, resolved }));
  annotations.forEach(({ body }) => ids.add(body));
  return { tree, annotations, texts: new Map([...ids].sort().map((id) => [id, document.getText(id).toString()])) };
}

/** A draft's versions, oldest first. */
export async function listVersions(database: Database, draft: string): Promise<VersionInfo[]> {
  const { rows } = await database.pool.query<VersionInfo>(
    'select id, parents, author, reason, created_at as "createdAt" from version where draft = $1 order by created_at', [draft]);
  return rows;
}

export async function readVersion(client: Pick<PoolClient, 'query'>, draft: string, id: string): Promise<Version> {
  const { rows: [row] } = await client.query<VersionInfo & { project: string; tree: string; texts: string; annotations: string }>(`
    select id, project, parents, author, reason, created_at as "createdAt", tree, texts, annotations
    from version where draft = $1 and id = $2`, [draft, id]);
  if (!row) throw new NotFound(`Draft ${draft} has no version ${id}.`);
  const { project, tree, texts: list, annotations, ...info } = row;
  const texts = JSON.parse(list) as [string, string][];
  const { rows: contents } = await client.query<{ hash: string; body: Buffer }>(
    'select hash, body from content where project = $1 and hash = any($2)', [project, [tree, ...texts.map(([, hash]) => hash)]]);
  const bodies = new Map(contents.map(({ hash, body }) => [hash, body.toString('utf8')]));
  const body = (hash: string): string => {
    const text = bodies.get(hash);
    if (text === undefined) throw new Error(`Version ${id} refers to missing content ${hash}.`);
    return text;
  };
  return {
    ...info, tree: JSON.parse(body(tree)) as Tree, texts: new Map(texts.map(([text, hash]) => [text, body(hash)])),
    annotations: JSON.parse(annotations) as PlacedAnnotation[],
  };
}

/**
 * Changes the live draft back to a version, as a new edit. What it replaces becomes
 * a version in the same transaction, so whatever was stored before is in history,
 * and whatever is stored after survives. Returns the text edit, for connected browsers.
 */
export async function restoreVersion(database: Database, draft: string, version: string, author: string): Promise<Uint8Array> {
  const update = await database.timings.time('restore', () => database.transaction(async (client) => {
    const state = await lockDraft(database, client, draft);
    const target = await readVersion(client, draft, version);
    await writeVersion(database, client, state, author, 'restoring');
    const { document } = state;
    const start = Y.encodeStateVector(document);
    const size = { added: 0, deleted: 0 };
    document.transact(() => target.texts.forEach((words, text) => rewrite(document.getText(text), words, size)));
    const edit = Y.encodeStateAsUpdate(document, start);
    await insertEdit(client, draft, author, edit, size);
    await database.step('restore:edited');

    const revision = state.revision + 1;
    await client.query('update draft set tree = $2, revision = $3, annotation_revision = annotation_revision + 1 where id = $1',
      [draft, JSON.stringify(target.tree), revision]);
    await client.query('insert into structural_edit (draft, revision, request, author, op) values ($1, $2, $3, $4, $5)',
      [draft, revision, randomUUID(), author, 'version']);
    // Annotations on texts that the version does not have are kept, for when what they are on is put back.
    const replaced = state.annotations.filter(({ text }) => target.texts.has(text));
    await client.query('delete from annotation where draft = $1 and id = any($2)',
      [draft, [...replaced, ...target.annotations].map(({ id }) => id)]);
    // The text is now the version's, so its offsets are exact.
    await insertAnnotations(client, draft, target.annotations.map((annotation) => anchored(document, annotation)));
    await database.step('restore:tree');
    return edit;
  }));
  await database.step('restore:committed');
  return update;
}

/** An annotation from a version, attached to a live document that has that version's text. */
export function anchored(document: Y.Doc, { range, ...annotation }: PlacedAnnotation): Annotation {
  return { ...annotation, ...anchorAt(document, annotation.text, range) };
}

export async function insertAnnotations(client: PoolClient, draft: string, annotations: readonly Annotation[]): Promise<void> {
  for (const { id, author, text, start, end, quote, body, resolved } of annotations) {
    await client.query(`
      insert into annotation (draft, id, author, text, "start", "end", quote, body, resolved) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [draft, id, author, text, start, end, quote, body, resolved]);
  }
}

/**
 * Changes a text to `wanted`, touching only what differs, so that cursors elsewhere
 * in it stay put. It works in whole words, so that what someone types meanwhile
 * cannot end up inside one. Adds what it changes to `size`.
 */
function rewrite(text: Y.Text, wanted: string, size: { added: number; deleted: number }): void {
  // Backwards, so that earlier positions stay valid.
  for (const { from, to, insert } of wordChanges(text.toString(), wanted).reverse()) {
    text.delete(from, to - from);
    text.insert(from, insert);
    size.deleted += to - from;
    size.added += insert.length;
  }
}
