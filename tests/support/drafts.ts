import * as Y from 'yjs';
import type { Snapshot } from '../../core/merge.ts';
import type { Database } from '../../server/database.ts';
import { loadDraft, toDocument } from '../../server/drafts.ts';
import { saveEdit } from '../../server/edits.ts';
import { createPerson, createProject } from '../../server/projects.ts';

/** The ID of the one text most tests edit, and a small draft that holds it. */
export const scene = 'scene';
export const small: Snapshot = { tree: { title: 'A draft', text: { $text: scene } }, texts: new Map([[scene, '']]), annotations: [] };

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export const wordsOf = (text: string): string[] => text.split(' ').filter(Boolean);

export async function newDraft(database: Database, contents = small) {
  const [ana, ben] = [await createPerson(database, 'Ana'), await createPerson(database, 'Ben')];
  return { ana, ben, ...await createProject(database, ana, 'A project', contents) };
}

/** The text edit that `change` makes to a document. */
export function edit(document: Y.Doc, change: () => void): Uint8Array {
  const start = Y.encodeStateVector(document);
  document.transact(change);
  return Y.encodeStateAsUpdate(document, start);
}

/** What a server would load after a restart. */
export async function storedDocument(database: Database, draft: string): Promise<Y.Doc> {
  return toDocument((await loadDraft(database, draft)).updates);
}
export async function storedText(database: Database, draft: string, text = scene): Promise<string> {
  return (await storedDocument(database, draft)).getText(text).toString();
}

/** Saves an edit as a server would that has just loaded the draft. */
export async function save(database: Database, draft: string, author: string, data: Uint8Array): Promise<void> {
  await saveEdit(database, draft, author, data, await storedDocument(database, draft));
}

/** What is stored, built from every edit ever made and without the snapshot. */
export async function rebuiltDocument(database: Database, draft: string): Promise<Y.Doc> {
  const { rows } = await database.pool.query<{ data: Buffer }>('select data from text_edit where draft = $1 order by id', [draft]);
  return toDocument(rows.map(({ data }) => data));
}
