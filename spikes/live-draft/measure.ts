import * as Y from 'yjs';
import { Database } from './database.ts';
import { DraftStore } from './store.ts';
import { scene, sceneTree } from './test-support.ts';

/** How the number of edits not yet folded affects loading, versions, and folding. */

const database = await Database.create();
const store = new DraftStore(database.url);
await store.createTables();

async function time(work: () => Promise<unknown>): Promise<string> {
  const start = performance.now();
  await work();
  return `${(performance.now() - start).toFixed(0)} ms`;
}

const read = async (draft: string) => {
  const document = new Y.Doc();
  const { updates } = await store.load(draft);
  document.transact(() => updates.forEach((update) => Y.applyUpdate(document, update)));
  return updates.reduce((bytes, update) => bytes + update.length, 0);
};

for (const count of [100, 1_800, 10_000, 50_000]) {
  const draft = `edits-${count}`;
  await store.createDraft(draft, sceneTree);
  const document = new Y.Doc();
  const text = document.getText(scene);
  const updates: Uint8Array[] = [];
  document.on('update', (update: Uint8Array) => updates.push(update));
  for (let step = 0, cursor = 0; step < count; step++) {
    if (Math.random() < 0.05) cursor = Math.floor(Math.random() * text.length);
    document.transact(() => {
      text.insert(cursor, 'some words');
      text.delete(cursor, 1);
    });
    cursor += 9;
  }
  const start = performance.now();
  for (let from = 0; from < updates.length; from += 50) {
    await Promise.all(updates.slice(from, from + 50).map((update) => store.save(draft, 'Ana', update)));
  }
  const save = ((performance.now() - start) / count).toFixed(2);
  let [before, after] = [0, 0];
  const row = {
    edits: count, characters: text.length, 'ms per save': save,
    load: await time(async () => { before = await read(draft); }),
    version: await time(() => store.createVersion(draft, 'Ana')),
    fold: await time(() => store.fold(draft)),
    'load after': await time(async () => { after = await read(draft); }),
    'KB before': Math.round(before / 1024), 'KB after': Math.round(after / 1024),
  };
  console.log(row);
}
await store.close();
await database.remove();
