import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import * as Y from 'yjs';
import { loadProject } from '../core/files.ts';
import type { PlacedAnnotation, Snapshot } from '../core/merge.ts';
import { locate } from '../live/anchors.ts';
import { edit, newDraft, pause, rebuiltDocument, save, scene, small, storedDocument, storedText, wordsOf } from '../tests/support/drafts.ts';
import { LocalPostgres } from '../dev/postgres.ts';
import { Database } from './database.ts';
import type { DatabaseOptions } from './database.ts';
import { personNamed } from './projects.ts';
import { foldEdits, insertEdit, loadDraft, lockDraft } from './drafts.ts';
import { anchored, createVersion, insertAnnotations, listVersions, readVersion, restoreVersion } from './versions.ts';

let postgres: LocalPostgres;
before(async () => { postgres = await LocalPostgres.create(); });
after(async () => { await postgres.remove(); });

async function open(t: TestContext, options?: DatabaseOptions): Promise<Database> {
  const database = new Database(postgres.url, options);
  t.after(() => database.close());
  await database.migrate();
  return database;
}

const plain = ({ tree, texts, annotations }: Snapshot) => ({ tree, texts: [...texts].sort(([a], [b]) => (a < b ? -1 : 1)), annotations });
const noteOn = (words: string, text: string, author: string, id: string = randomUUID()): PlacedAnnotation => {
  const from = text.indexOf(words);
  return { id, author, text: scene, range: { from, to: from + words.length }, quote: words, body: 'note', resolved: false };
};

test('tables are made once, even by several servers at the same time', async (t) => {
  const databases = [1, 2, 3].map(() => new Database(postgres.url));
  t.after(() => Promise.all(databases.map((database) => database.close())));
  await Promise.all(databases.map((database) => database.migrate()));
  const [database] = databases as [Database];
  await database.migrate();
  const { rows } = await database.pool.query<{ number: number }>('select number from schema_change order by number');
  assert.deepEqual(rows.map(({ number }) => number), rows.map((_, index) => index + 1));

  await database.pool.query('insert into schema_change (number) values (1000)');
  await assert.rejects(database.migrate(), /newer version of cold-open/);
  await database.pool.query('delete from schema_change where number = 1000');
});

test('a person is added once, even by several connections at the same time', async (t) => {
  const database = await open(t);
  await Promise.all(Array.from({ length: 8 }, () => database.pool.query('select pg_sleep(0.05)'))); // Opens the connections first.
  for (const name of ['Ana', 'Ben', 'Cy']) {
    const ids = await Promise.all(Array.from({ length: 8 }, () => personNamed(database, name)));
    assert.equal(new Set(ids).size, 1);
  }
});

test('a whole play comes back as it was, from its draft, its first version, and its edits alone', async (t) => {
  const database = await open(t);
  const { document: tree, texts } = await loadProject(fs, fileURLToPath(new URL('../fixtures/earnest', import.meta.url)));
  const { draft, ana } = await newDraft(database, { tree, texts, annotations: [] });
  const live = await loadDraft(database, draft);
  assert.deepEqual(live.tree, tree);
  for (const document of [await storedDocument(database, draft), await rebuiltDocument(database, draft)]) {
    for (const [id, words] of texts) assert.equal(document.getText(id).toString(), words);
  }
  const [first, ...rest] = await listVersions(database, draft);
  assert.deepEqual(rest, []);
  assert.deepEqual([first!.reason, first!.author, first!.parents], ['created', ana, []]);
  assert.deepEqual(plain(await readVersion(database.pool, draft, first!.id)), plain({ tree, texts, annotations: [] }));
});

test('versions keep each state, share unchanged content, and are not made when nothing changed', async (t) => {
  const database = await open(t);
  const { project, draft, ana, ben } = await newDraft(database);
  const document = await storedDocument(database, draft);
  const [created] = await listVersions(database, draft);
  await save(database, draft, ana, edit(document, () => document.getText(scene).insert(0, 'Fog 🌫️ rolls in.')));
  const first = await createVersion(database, draft, null, 'paused');
  const contents = async () => (await database.pool.query('select from content where project = $1', [project])).rowCount;
  const before = await contents();
  assert.equal(await createVersion(database, draft, ben, 'writing'), first);
  await save(database, draft, ben, edit(document, () => document.getText(scene).delete(0, 4)));
  const second = await createVersion(database, draft, ben, 'writing');
  assert.equal(await contents(), before! + 1, 'only the changed text is stored again');
  assert.deepEqual((await listVersions(database, draft)).map(({ id, parents, author, reason }) => [id, parents, author, reason]), [
    [created!.id, [], ana, 'created'], [first, [created!.id], null, 'paused'], [second, [first], ben, 'writing'],
  ]);
  const words = async (id: string) => (await readVersion(database.pool, draft, id)).texts.get(scene);
  assert.deepEqual([await words(first), await words(second)], ['Fog 🌫️ rolls in.', '🌫️ rolls in.']);
  // Each edit says which version has it first.
  const { rows } = await database.pool.query<{ author: string; version: string }>('select author, version from text_edit where draft = $1 order by id', [draft]);
  assert.deepEqual(rows, [{ author: ana, version: created!.id }, { author: ana, version: first }, { author: ben, version: second }]);

  const other = await newDraft(database);
  await assert.rejects(readVersion(database.pool, other.draft, first), /has no version/);
  await assert.rejects(restoreVersion(database, other.draft, first, ana), /has no version/);
});

test('folding keeps the text and every edit, and only folds what a version has', async (t) => {
  const database = await open(t);
  const { draft, ana } = await newDraft(database);
  const document = await storedDocument(database, draft);
  const add = (word: string) => save(database, draft, ana, edit(document, () => document.getText(scene).insert(document.getText(scene).length, word)));
  const updates = async () => (await loadDraft(database, draft)).updates.length;
  for (const word of ['one ', 'two ', 'three ']) await add(word);
  assert.equal(await foldEdits(database, draft), 1, 'the first text, which is in the first version');
  await createVersion(database, draft, ana, 'paused');
  await add('four ');
  assert.equal(await updates(), 5);
  assert.equal(await foldEdits(database, draft), 3);
  assert.equal(await updates(), 2, 'the snapshot, and the edit that no version has');
  await createVersion(database, draft, ana, 'paused');
  assert.equal(await foldEdits(database, draft), 1);
  assert.equal(await foldEdits(database, draft), 0);
  for (const stored of [await storedDocument(database, draft), await rebuiltDocument(database, draft)]) {
    assert.equal(stored.getText(scene).toString(), 'one two three four ');
  }
});

test('an edit stored before the one it depends on is kept through versions and folding', async (t) => {
  const database = await open(t);
  const { draft, ana } = await newDraft(database);
  const document = await storedDocument(database, draft);
  const text = document.getText(scene);
  await save(database, draft, ana, edit(document, () => text.insert(0, 'one ')));
  const lost = edit(document, () => text.insert(4, 'two '));
  await save(database, draft, ana, edit(document, () => { text.insert(8, 'three '); text.delete(4, 1); }));
  const early = await createVersion(database, draft, ana, 'paused');
  assert.equal((await readVersion(database.pool, draft, early)).texts.get(scene), 'one ');
  assert.equal(await foldEdits(database, draft), 3);
  assert.equal(await storedText(database, draft), 'one ');

  await save(database, draft, ana, lost);
  const late = await createVersion(database, draft, ana, 'paused');
  assert.equal(await foldEdits(database, draft), 1);
  assert.equal(await storedText(database, draft), 'one wo three ');
  assert.equal((await readVersion(database.pool, draft, late)).texts.get(scene), 'one wo three ');
});

test('folding keeps an edit that was committed after a later one', async (t) => {
  const database = await open(t);
  const { draft, ana, ben } = await newDraft(database);
  const [anas, bens] = [await storedDocument(database, draft), await storedDocument(database, draft)];
  // Ben's edit takes its place in the log first, but commits only after Ana's is in a version.
  const slow = new pg.Client({ connectionString: postgres.url });
  await slow.connect();
  t.after(() => slow.end());
  await slow.query('begin');
  await insertEdit(slow, draft, ben, edit(bens, () => bens.getText(scene).insert(0, 'ben ')), { added: 4, deleted: 0 });
  await save(database, draft, ana, edit(anas, () => anas.getText(scene).insert(0, 'ana ')));
  await createVersion(database, draft, ana, 'paused');
  await slow.query('commit');
  assert.equal(await foldEdits(database, draft), 2);
  assert.deepEqual(wordsOf(await storedText(database, draft)).sort(), ['ana', 'ben']);
});

test('people can go on saving while a version is being made', async (t) => {
  let during: (() => Promise<void>) | undefined;
  const database = await open(t, { afterStep: async (step) => { if (step === 'version:written') await during?.(); } });
  const { draft, ana, ben } = await newDraft(database);
  const document = await storedDocument(database, draft);
  const add = (word: string) => save(database, draft, ana, edit(document, () => document.getText(scene).insert(0, word)));
  await add('before ');
  during = () => add('during ');
  const version = await createVersion(database, draft, ben, 'writing');
  assert.equal((await readVersion(database.pool, draft, version)).texts.get(scene), 'before ');
  assert.equal(await storedText(database, draft), 'during before ');
});

test('restoring a version puts back its text, tree, and notes, and keeps what it replaced', async (t) => {
  const database = await open(t);
  const words = 'Fog 😀 rolls in. Mara waits.';
  const kept = noteOn('Mara', words, '');
  const { draft, ana, ben } = await newDraft(database, { ...small, texts: new Map([[scene, words]]) });
  const change = (work: (document: Y.Doc) => void) => database.transaction(async (client) => {
    const { document } = await lockDraft(database, client, draft);
    await insertEdit(client, draft, ben, edit(document, () => work(document)), { added: 0, deleted: 0 });
    return document;
  });
  const noted = await change((document) => document.getText('note').insert(0, 'Who is she?'));
  await database.transaction((client) => insertAnnotations(client, draft, [anchored(noted, { ...kept, author: ana })]));
  const version = await createVersion(database, draft, ana, 'paused');
  const original = await readVersion(database.pool, draft, version);
  assert.deepEqual(original.annotations, [{ ...kept, author: ana }]);
  assert.equal(original.texts.get('note'), 'Who is she?');

  // A cursor, which should not move. The two emoji share their first half.
  const open_ = await storedDocument(database, draft);
  const cursor = Y.createRelativePositionFromTypeIndex(open_.getText(scene), words.indexOf('waits'));
  const changed = await change((document) => {
    const text = document.getText(scene);
    text.delete(4, 2);
    text.insert(4, '😁');
    text.delete(text.toString().indexOf('Mara'), 5);
    document.getText('added').insert(0, 'Another scene.');
  });
  const added = { ...noteOn('scene', 'Another scene.', ana), text: 'added' };
  await database.transaction(async (client) => {
    await client.query('update draft set tree = $2 where id = $1', [draft, JSON.stringify({ ...small.tree, more: { $text: 'added' } })]);
    await insertAnnotations(client, draft, [anchored(changed, added)]);
  });
  const before = await loadDraft(database, draft);

  const update = await restoreVersion(database, draft, version, ben);
  const live = await loadDraft(database, draft);
  const document = await storedDocument(database, draft);
  assert.equal(document.getText(scene).toString(), words);
  assert.deepEqual([live.tree, live.revision, live.annotationRevision > before.annotationRevision], [small.tree, before.revision + 1, true]);
  assert.deepEqual(live.annotations.map((note) => [note.id, locate(document, note)]).sort(), [
    [kept.id, kept.range], [added.id, added.range], // Its scene is gone, but may be put back.
  ].sort());
  const now = await createVersion(database, draft, ben, 'paused');
  assert.deepEqual(plain(await readVersion(database.pool, draft, now)), plain(original));

  const replaced = (await listVersions(database, draft)).at(-2)!;
  assert.deepEqual([replaced.reason, replaced.author], ['restoring', ben]);
  const { texts, annotations } = await readVersion(database.pool, draft, replaced.id);
  assert.deepEqual([texts.get(scene), texts.get('added')], ['Fog 😁 rolls in. waits.', 'Another scene.']);
  assert.equal(annotations.find(({ id }) => id === kept.id)!.range, null);

  assert.equal(new Set(Y.decodeUpdate(update).structs.map(({ id }) => id.client)).size, 1, 'the edit holds only what changed');
  // A browser that was connected gets the same text, and keeps its place.
  for (const each of [Y.encodeStateAsUpdate(changed), update]) Y.applyUpdate(open_, each);
  assert.equal(open_.getText(scene).toString(), words);
  assert.equal(Y.createAbsolutePositionFromRelativePosition(cursor, open_)?.index, words.indexOf('waits'));
});

test('what someone types during a restore is kept, and never ends up inside a word', async (t) => {
  let during: (() => Promise<void>) | undefined;
  const database = await open(t, { afterStep: async (step) => { if (step === 'version:included') await during?.(); } });
  const { draft, ana, ben } = await newDraft(database, { ...small, texts: new Map([[scene, 'boat']]) });
  const [version] = await listVersions(database, draft);
  const document = await storedDocument(database, draft);
  const text = document.getText(scene);
  await save(database, draft, ana, edit(document, () => { text.delete(0, 4); text.insert(0, 'bit goat'); }));
  // Letter by letter, "b" and "oat" would stay, with Ana's words between them.
  during = () => save(database, draft, ana, edit(document, () => text.insert(4, 'a big ')));
  await restoreVersion(database, draft, version!.id, ben);
  assert(['boata big ', 'a big boat'].includes(await storedText(database, draft)), await storedText(database, draft));
});

test('a version holds the tree, text, and notes from one moment, and history is one line', async (t) => {
  // Pausing inside each transaction leaves time for the others to interfere.
  const database = await open(t, { afterStep: () => pause(Math.random() * 3) });
  const tree = (count: number) => ({ count, text: { $text: scene }, counter: { $text: 'counter' } });
  const { draft, ana, ben } = await newDraft(database, { tree: tree(0), texts: new Map([[scene, ''], ['counter', '0'], ['note', '']]), annotations: [] });
  const note = randomUUID();
  const typing = await storedDocument(database, draft);
  let stop = false;
  const failures: unknown[] = [];
  const repeat = async (work: (step: number) => Promise<unknown>) => {
    try {
      for (let step = 1; !stop; step++) await work(step);
    } catch (error) { failures.push(error); stop = true; }
  };
  const typed: string[] = [];
  let changes = 0;
  const work = [
    repeat(async (step) => {
      await save(database, draft, ben, edit(typing, () => typing.getText(scene).insert(0, `w${step} `)));
      typed.push(`w${step}`);
    }),
    repeat((count) => database.transaction(async (client) => {
      const { document } = await lockDraft(database, client, draft);
      const counter = document.getText('counter');
      const words = String(count);
      await insertEdit(client, draft, ana, edit(document, () => { counter.delete(0, counter.length); counter.insert(0, words); }), { added: 0, deleted: 0 });
      await pause(Math.random() * 3);
      await client.query('update draft set tree = $2, revision = revision + 1 where id = $1', [draft, JSON.stringify(tree(count))]);
      await client.query('delete from annotation where draft = $1', [draft]);
      await insertAnnotations(client, draft, [anchored(document, { ...noteOn(words, words, ana, note), text: 'counter' })]);
      changes = count;
    })),
    ...[1, 2].map(() => repeat(() => createVersion(database, draft, null, 'writing'))),
    ...[1, 2].map(() => repeat(() => foldEdits(database, draft))),
    repeat(async () => assert.match(await storedText(database, draft, 'counter'), /^\d+$/)),
  ];
  await pause(3000);
  stop = true;
  await Promise.all(work);
  assert.deepEqual(failures, []);

  const list = await listVersions(database, draft);
  assert(list.length > 10 && changes > 10);
  for (const [index, { id, parents }] of list.entries()) {
    assert.deepEqual(parents, index ? [list[index - 1]!.id] : [], 'each version follows the one listed before it');
    const { tree: { count }, texts, annotations } = await readVersion(database.pool, draft, id);
    assert.equal(texts.get('counter'), String(count));
    if (count) assert.deepEqual(annotations.map(({ quote, range }) => [quote, range]), [[String(count), { from: 0, to: String(count).length }]]);
  }
  for (const stored of [await storedDocument(database, draft), await rebuiltDocument(database, draft)]) {
    assert.deepEqual(wordsOf(stored.getText(scene).toString()).sort(), [...typed].sort());
  }
  t.diagnostic(`${list.length} versions, ${typed.length} edits, ${changes} tree changes`);
});
