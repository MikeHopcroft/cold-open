import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import pg from 'pg';
import * as Y from 'yjs';
import { anchorAt } from './anchors.ts';
import type { Annotation } from './annotations.ts';
import { DraftClient } from './client.ts';
import { Database } from './database.ts';
import { startServer } from './server.ts';
import { DraftStore } from './store.ts';
import type { StoreOptions } from './store.ts';
import { pause, read, scene, sceneTree, storedText, type, until, wordsOf } from './test-support.ts';

/** Stage 2: versions, folding, and restoring, without crashes. */

let database: Database;
before(async () => { database = await Database.create(); });
after(async () => { await database.remove(); });
console.error = () => undefined;

let drafts = 0;

async function openStore(t: TestContext, options?: StoreOptions, tree: Record<string, unknown> = sceneTree) {
  const draft = `versions-${++drafts}`;
  const store = new DraftStore(database.url, options);
  await store.createTables();
  await store.createDraft(draft, tree);
  t.after(() => store.close());
  return { draft, store };
}

async function openServer(t: TestContext, options?: StoreOptions) {
  const { draft, store } = await openStore(t, options);
  const server = await startServer(store);
  const clients: DraftClient[] = [];
  t.after(async () => {
    for (const client of clients) client.destroy();
    await server.stop();
  });
  const open = (author: string) => {
    const client = new DraftClient({ url: server.url, draft, author, saveDelay: 5 });
    clients.push(client);
    return client;
  };
  return { draft, store, server, open };
}

/** A text edit made outside any client. */
function edit(document: Y.Doc, change: () => void): Uint8Array {
  const start = Y.encodeStateVector(document);
  document.transact(change);
  return Y.encodeStateAsUpdate(document, start);
}

/** An annotation on the whole counter, which quotes it. */
const noteOn = (document: Y.Doc, count: number): Annotation => ({
  id: 'note', author: 'Ana', body: 'note-body', resolved: false, quote: String(count),
  ...anchorAt(document, 'counter', { from: 0, to: String(count).length }),
});

test('versions keep each state, share unchanged content, and are not made when nothing changed', async (t) => {
  const { draft, store } = await openStore(t);
  const document = new Y.Doc();
  const empty = await store.createVersion(draft, 'Ana');
  await store.save(draft, 'Ana', edit(document, () => document.getText(scene).insert(0, 'Fog 🌫️ \0 rolls in.')));
  const first = await store.createVersion(draft, 'Ana');
  assert.equal(await store.createVersion(draft, 'Ben'), first);
  await store.save(draft, 'Ben', edit(document, () => document.getText(scene).delete(0, 4)));
  const second = await store.createVersion(draft, 'Ben');
  assert.deepEqual(await store.versions(draft), [empty, first, second]);
  const [a, b] = [await store.loadVersion(first), await store.loadVersion(second)];
  assert.equal(a.texts.get(scene), 'Fog 🌫️ \0 rolls in.');
  assert.equal(b.texts.get(scene), '🌫️ \0 rolls in.');
  assert.deepEqual([a.parents, b.parents, b.author], [[empty], [first], 'Ben']);
  assert.deepEqual(b.tree, sceneTree);
});

test('folding keeps the text, and only folds edits that a version covers', async (t) => {
  const { draft, store } = await openStore(t);
  const document = new Y.Doc();
  const add = (word: string) => store.save(draft, 'Ana', edit(document, () => document.getText(scene).insert(document.getText(scene).length, word)));
  for (const word of ['one ', 'two ', 'three ']) await add(word);
  assert.equal(await store.fold(draft), 0);
  await store.createVersion(draft, 'Ana');
  await add('four ');
  assert.equal(await store.fold(draft), 3);
  assert.equal((await store.edits(draft)).length, 1);
  assert.equal(await storedText(store, draft), 'one two three four ');
  await store.createVersion(draft, 'Ana');
  assert.equal(await store.fold(draft), 1);
  assert.equal(await storedText(store, draft), 'one two three four ');
});

test('an edit stored before the one it depends on is kept through versions and folding', async (t) => {
  const { draft, store } = await openStore(t);
  const document = new Y.Doc();
  const text = document.getText(scene);
  await store.save(draft, 'Ana', edit(document, () => text.insert(0, 'one ')));
  const lost = edit(document, () => text.insert(4, 'two '));
  const later = edit(document, () => { text.insert(8, 'three '); text.delete(4, 1); });
  await store.save(draft, 'Ana', later);
  const early = await store.createVersion(draft, 'Ana');
  assert.equal((await store.loadVersion(early)).texts.get(scene), 'one ');
  assert.equal(await store.fold(draft), 2);
  assert.equal(await storedText(store, draft), 'one ');

  await store.save(draft, 'Ana', lost);
  assert.equal(await storedText(store, draft), 'one wo three ');
  const version = await store.createVersion(draft, 'Ana');
  assert.equal(await store.fold(draft), 1);
  assert.equal(await storedText(store, draft), 'one wo three ');
  assert.equal((await store.loadVersion(version)).texts.get(scene), 'one wo three ');
});

test('folding keeps an edit that was committed after a later one', async (t) => {
  const { draft, store } = await openStore(t);
  const [ana, ben] = [new Y.Doc(), new Y.Doc()];
  // Ben's edit takes its place in the log first, but commits only after Ana's is in a version.
  const slow = new pg.Client({ connectionString: database.url });
  await slow.connect();
  t.after(() => slow.end());
  await slow.query('begin');
  await slow.query('insert into text_edit (draft, author, data) values ($1, $2, $3)',
    [draft, 'Ben', Buffer.from(edit(ben, () => ben.getText(scene).insert(0, 'ben ')))]);
  await store.save(draft, 'Ana', edit(ana, () => ana.getText(scene).insert(0, 'ana ')));
  await store.createVersion(draft, 'Ana');
  await slow.query('commit');
  assert.equal(await store.fold(draft), 1);
  assert.deepEqual(wordsOf(await storedText(store, draft)).sort(), ['ana', 'ben']);
});

test('people can go on saving while a version is being made', async (t) => {
  let during: (() => Promise<void>) | undefined;
  const { draft, store } = await openStore(t, { afterStep: async (step) => { if (step === 'version:written') await during?.(); } });
  const document = new Y.Doc();
  during = () => store.save(draft, 'Ana', edit(document, () => document.getText(scene).insert(0, 'typed ')));
  await store.createVersion(draft, 'Ben');
  assert.equal(await storedText(store, draft), 'typed ');
});

test('a version holds the tree, text, and annotations from one moment', async (t) => {
  // Pausing inside each transaction leaves time for the others to interfere.
  const { draft, store } = await openStore(t, { afterStep: () => pause(Math.random() * 3) },
    { count: 0, text: { $text: scene }, counter: { $text: 'counter' } });
  const typing = new Y.Doc();
  const structure = new Y.Doc();
  await store.saveStructure(draft, 'Ana', {
    tree: { count: 0, text: { $text: scene }, counter: { $text: 'counter' } },
    text: edit(structure, () => structure.getText('counter').insert(0, '0')), annotations: [noteOn(structure, 0)],
  });
  let stop = false;
  const failures: unknown[] = [];
  const repeat = async (work: (step: number) => Promise<unknown>) => {
    try {
      for (let step = 1; !stop; step++) await work(step);
    } catch (error) { failures.push(error); stop = true; }
  };
  const typed: string[] = [];
  const work = [
    repeat(async (step) => {
      await store.save(draft, 'Ben', edit(typing, () => typing.getText(scene).insert(0, `w${step} `)));
      typed.push(`w${step}`);
    }),
    repeat((count) => {
      const text = edit(structure, () => { const counter = structure.getText('counter'); counter.delete(0, counter.length); counter.insert(0, String(count)); });
      return store.saveStructure(draft, 'Ana', {
        tree: { count, text: { $text: scene }, counter: { $text: 'counter' } }, text, annotations: [noteOn(structure, count)],
      });
    }),
    repeat(() => store.createVersion(draft, 'Cy')),
    repeat(() => store.createVersion(draft, 'Di')),
    repeat(() => store.fold(draft)),
    repeat(() => store.fold(draft)),
    repeat(async () => assert.match(await storedText(store, draft, 'counter'), /^\d+$/)),
  ];
  await pause(4000);
  stop = true;
  await Promise.all(work);
  assert.deepEqual(failures, []);

  const versions = await Promise.all((await store.versions(draft)).map((id) => store.loadVersion(id)));
  for (const { tree, texts, annotations } of versions) {
    assert.equal(texts.get('counter'), String(tree.count));
    if (annotations.length) {
      assert.equal(annotations[0]!.quote, String(tree.count));
      assert.deepEqual(annotations[0]!.range, { from: 0, to: String(tree.count).length });
    }
  }
  // One line of history: every version but the first follows exactly one other.
  assert.equal(new Set(versions.flatMap((version) => version.parents)).size, versions.length - 1);
  assert.deepEqual(wordsOf(await storedText(store, draft)).sort(), typed.sort());
  t.diagnostic(`${versions.length} versions, ${typed.length} edits, ${String(versions.at(-1)!.tree.count)} tree changes`);
});

test('restoring a version reaches connected clients, and loses nothing that was typed', async (t) => {
  const { draft, store, server, open } = await openServer(t);
  const [ana, ben] = [open('Ana'), open('Ben')];
  type(ana, 'one two three ');
  await until(() => ana.saved && read(ben) === read(ana), 'both have the text');
  const version = await store.createVersion(draft, 'Ana');
  ana.text(scene).delete(0, 8);
  type(ben, 'four ');
  await until(() => ana.saved && ben.saved, 'the changes are saved');

  // Ben goes on typing while the version is restored.
  let stop = false;
  const typed: string[] = [];
  const typing = (async () => {
    for (let step = 0; !stop; step++) { typed.push(`b${step}`); type(ben, `b${step} `); await pause(3); }
  })();
  await pause(50);
  await server.restore(draft, version, 'Ana');
  await pause(50);
  stop = true;
  await typing;
  await until(() => ana.saved && ben.saved, 'everything is saved');
  const text = await storedText(store, draft);
  await until(() => read(ana) === text && read(ben) === text, 'both see the stored text');

  assert.ok(text.startsWith('one two three '), text);
  assert.ok(!text.includes('four'), text);
  // Each of Ben's words is either live, or in the version made just before the restore.
  const before = await store.loadVersion((await store.versions(draft)).at(-1)!);
  assert.ok(before.texts.get(scene)!.includes('four'));
  const kept = new Set([...wordsOf(text), ...wordsOf(before.texts.get(scene)!)]);
  assert.deepEqual(typed.filter((word) => !kept.has(word)), []);
  assert.deepEqual((await store.load(draft)).tree, sceneTree);
});

test('restoring changes only what differs, without breaking an emoji', async (t) => {
  const { draft, store, server, open } = await openServer(t);
  const ana = open('Ana');
  type(ana, 'Fog 😀 rolls in. Mara waits.');
  await until(() => ana.saved, 'the text is saved');
  const version = await store.createVersion(draft, 'Ana');
  const cursor = Y.createRelativePositionFromTypeIndex(ana.text(scene), read(ana).indexOf('waits'));
  // These two emoji share their first half.
  ana.text(scene).delete(4, 2);
  ana.text(scene).insert(4, '😁');
  await until(() => ana.saved, 'the change is saved');
  await server.restore(draft, version, 'Ana');
  await until(() => read(ana) === 'Fog 😀 rolls in. Mara waits.', 'the text is back');
  assert.equal(Y.createAbsolutePositionFromRelativePosition(cursor, ana.document)?.index, read(ana).indexOf('waits'));
});

test('a restore that is stored but reported as failed still reaches everyone', async (t) => {
  let fail = false;
  const { draft, store, server, open } = await openServer(t, {
    afterStep: (step) => { if (fail && step === 'restore:committed') throw new Error('The reply was lost.'); },
  });
  const ana = open('Ana');
  type(ana, 'one ');
  await until(() => ana.saved, 'the text is saved');
  const version = await store.createVersion(draft, 'Ana');
  type(ana, 'two ');
  await until(() => ana.saved, 'the change is saved');
  fail = true;
  await assert.rejects(server.restore(draft, version, 'Ana'));
  assert.equal(await storedText(store, draft), 'one ');
  await until(() => read(ana) === 'one ', 'Ana sees what is stored');
});
