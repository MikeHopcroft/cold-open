import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import * as Y from 'yjs';
import { mapAnchor } from '../../core/annotations.ts';
import type { Anchor as CoreAnchor } from '../../core/annotations.ts';
import { anchorAt, locate } from './anchors.ts';
import { DraftClient } from './client.ts';
import { Database } from './database.ts';
import { startServer } from './server.ts';
import { DraftStore } from './store.ts';
import type { StoreOptions } from './store.ts';
import type { Outcome } from './structure.ts';
import { earnest, pause, until } from './test-support.ts';
import type { Node } from './tree.ts';

/** Stage 4: annotations stay with their words. */

let database: Database;
before(async () => { database = await Database.create(); });
after(async () => { await database.remove(); });
console.error = () => undefined;

let drafts = 0;
const quote = 'rolls over';
const original = 'Fog rolls over the hill.';

async function setUp(t: TestContext, options?: StoreOptions) {
  const draft = `annotations-${++drafts}`;
  const store = new DraftStore(database.url, options);
  await store.createTables();
  const { tree, texts } = await earnest();
  const script = tree.script as Node;
  const scene = ((script.acts as Node[])[0]!.scenes as Node[])[1]!;
  const text = (scene.text as { $text: string }).$text;
  texts.set(text, original);
  await store.createDraft(draft, tree, texts);
  let server = await startServer(store);
  const port = Number(new URL(server.url).port);
  const clients: DraftClient[] = [];
  t.after(async () => {
    for (const client of clients) client.destroy();
    await server.stop();
    await store.close();
  });
  const open = async (author: string) => {
    const client = new DraftClient({ url: server.url, draft, author, saveDelay: 5 });
    clients.push(client);
    await until(() => client.online && client.provider.synced, `${author} has the draft`);
    return client;
  };
  const restart = async () => { await server.stop(); server = await startServer(store, { port }); };
  return { draft, store, scene, text, open, restart, restore: (version: string) => server.restore(draft, version, 'Ana') };
}

const done = (outcome: Outcome) => {
  assert.ok(outcome.done, JSON.stringify(outcome));
  return outcome.node;
};
const annotate = async (client: DraftClient, text: string, words = quote, note = 'Too slow?') => {
  const from = client.text(text).toString().indexOf(words);
  return done(await client.annotate(text, { from, to: from + words.length }, note));
};
const see = (client: DraftClient, id: string) => {
  const { words, touched, range } = client.annotations.find((annotation) => annotation.id === id)!;
  return { words, touched, detached: range === null };
};
const attached = { words: quote, touched: false, detached: false };
const both = async (clients: readonly DraftClient[], text: string, id: string) => {
  await until(() => clients.every((client) => client.saved && client.annotations.some((annotation) => annotation.id === id))
    && new Set(clients.map((client) => client.text(text).toString())).size === 1, 'everyone has the same');
};

test('a note stays on its words while others type, without being saved again', async (t) => {
  const { draft, store, text, open } = await setUp(t);
  const [ana, ben] = [await open('Ana'), await open('Ben')];
  const id = await annotate(ana, text);
  await both([ana, ben], text, id);
  const saved = await store.load(draft);
  for (let step = 0; step < 50; step++) {
    ben.text(text).insert(0, `b${step} `);
    ana.text(text).insert(ana.text(text).length, ` a${step}`);
    await pause(2);
  }
  await both([ana, ben], text, id);
  assert.deepEqual([see(ana, id), see(ben, id)], [attached, attached]);
  const { annotations, annotationRevision } = await store.load(draft);
  assert.deepEqual([annotations, annotationRevision], [saved.annotations, saved.annotationRevision]);
  assert.equal(ben.revision, 1, 'The tree did not change.');
  const [note] = ben.annotations;
  assert.equal(ben.text(note!.body).toString(), 'Too slow?');
});

test('ranges match the core until an end is deleted, and always cover what is left of the words', (t) => {
  let [compared, unequal, attachedDiffers] = [0, 0, 0];
  for (let run = 0; run < 5000; run++) {
    const document = new Y.Doc();
    const text = document.getText('t');
    text.insert(0, 'abcdefghijklmnop');
    const words = 'fghijk';
    const anchor = anchorAt(document, 't', { from: 5, to: 11 });
    let core: CoreAnchor = { range: { from: 5, to: 11 }, touched: false };
    let intact = true;
    for (let step = 0; step < 6; step++) {
      const from = Math.floor(Math.random() * (text.length + 1));
      const to = Math.min(text.length, from + (Math.random() < 0.5 ? 0 : Math.floor(Math.random() * 5)));
      const insert = from === to || Math.random() < 0.4 ? 'XY' : '';
      const now = text.toString();
      if ([words[0]!, words.at(-1)!].some((end) => now.slice(from, to).includes(end))) intact = false;
      core = mapAnchor(core, [{ from, to, insert }], text.length);
      document.transact(() => { text.delete(from, to - from); text.insert(from, insert); });

      const here = locate(document, anchor);
      const left = [...words].map((letter) => text.toString().indexOf(letter)).filter((index) => index >= 0);
      if (left.length) assert.ok(here && here.from <= left[0]! && left.at(-1)! < here.to, 'It covers every surviving character.');
      if (intact) assert.deepEqual(here, core.range);
      compared++;
      if (JSON.stringify(here) !== JSON.stringify(core.range)) unequal++;
      if ((here === null) !== (core.range === null)) attachedDiffers++;
    }
  }
  assert.ok(unequal > 0 && unequal < compared / 3);
  t.diagnostic(`${compared} edits: ranges differ after ${unequal}, and only one method is detached after ${attachedDiffers}`);
});

test('deleting some or all of the words, then undoing, gives everyone the same note back', async (t) => {
  const { text, open } = await setUp(t);
  const [ana, ben] = [await open('Ana'), await open('Ben')];
  const id = await annotate(ana, text);
  await both([ana, ben], text, id);
  for (const [from, length, left] of [[4, 5, ' over'], [4, 10, ''], [0, original.length, '']] as const) {
    ana.text(text).delete(from, length);
    await until(() => ben.text(text).length === original.length - length, 'Ben sees the deletion');
    const expected = { words: left, touched: true, detached: left === '' };
    assert.deepEqual([see(ana, id), see(ben, id)], [expected, expected]);
    ana.undo(text);
    await until(() => ben.text(text).toString() === original && see(ben, id).words === quote, 'Ben sees the note again');
    await until(() => see(ana, id).words === quote, 'Ana sees the note again');
    assert.deepEqual([see(ana, id), see(ben, id)], [attached, attached]);
    await pause(600); // Yjs would otherwise join the next edit to this one for undoing.
  }
});

test('notes are exact after folding and restarting', async (t) => {
  const { draft, store, text, open, restart } = await setUp(t);
  const ana = await open('Ana');
  const id = await annotate(ana, text);
  // Its first character is gone, so its start holds on to a deleted character.
  ana.text(text).delete(4, 1);
  ana.text(text).insert(0, 'The ');
  await until(() => ana.saved, 'Ana is saved');
  await store.createVersion(draft, 'Ana');
  assert.ok(await store.fold(draft) > 0);
  await restart();
  const ben = await open('Ben');
  await both([ben], text, id);
  assert.deepEqual(see(ben, id), { words: 'olls over', touched: true, detached: false });
});

test('restoring a version puts notes back exactly, while someone types', async (t) => {
  const { draft, store, text, open, restore } = await setUp(t);
  const [ana, ben] = [await open('Ana'), await open('Ben')];
  const [kept, removed, detached] = [await annotate(ana, text), await annotate(ana, text, 'hill'), await annotate(ana, text, 'Fog')];
  ana.text(text).delete(0, 4);
  await until(() => ana.saved, 'Ana is saved');
  const version = await store.createVersion(draft, 'Ana');
  const { annotations } = await store.loadVersion(version);
  assert.deepEqual(new Map(annotations.map(({ id, range }) => [id, range])),
    new Map([[kept, { from: 0, to: 10 }], [removed, { from: 15, to: 19 }], [detached, null]].sort() as [string, object | null][]));

  ana.text(text).delete(0, 8);
  done(await ana.changeAnnotation({ op: 'unannotate', id: removed }));
  done(await ana.changeAnnotation({ op: 'resolve', id: kept, resolved: true }));
  const later = await annotate(ana, text, 'the');
  await until(() => ana.saved, 'Ana is saved');
  let stop = false;
  const typing = (async () => { while (!stop) { ben.text(text).insert(0, 'b'); await pause(2); } })();
  await pause(20);
  await restore(version);
  await pause(20);
  stop = true;
  await typing;
  await both([ana, ben], text, removed);
  for (const client of [ana, ben]) {
    assert.deepEqual(see(client, kept), attached);
    assert.equal(see(client, removed).words, 'hill');
    assert.equal(see(client, detached).detached, true);
    assert.ok(!client.annotations.some((annotation) => annotation.id === later));
    assert.equal(client.annotations.find((annotation) => annotation.id === kept)!.resolved, false);
  }
  // The later note is in the version made just before restoring.
  const before = await store.loadVersion((await store.versions(draft)).at(-1)!);
  assert.ok(before.annotations.some((annotation) => annotation.id === later));
  assert.equal(before.texts.get(before.annotations.find((annotation) => annotation.id === later)!.body), 'Too slow?');
});

test('notes survive moving, deleting, and restoring their scene, and restoring a version meanwhile', async (t) => {
  const { draft, store, scene, text, open, restore } = await setUp(t);
  const ana = await open('Ana');
  const id = await annotate(ana, text);
  const acts = (ana.tree!.script as Node).acts as Node[];
  done(await ana.change({ op: 'move', node: scene.$id, to: { parent: acts[2]!.$id, field: 'scenes', after: null } }));
  assert.deepEqual(see(ana, id), attached);
  done(await ana.change({ op: 'remove', node: scene.$id }));
  const without = await store.createVersion(draft, 'Ana');
  assert.deepEqual((await store.loadVersion(without)).annotations, []);
  await restore(without);
  await until(() => ana.revision === 4, 'the version is restored');
  done(await ana.change({ op: 'restore', node: scene.$id }));
  assert.deepEqual(see(ana, id), attached);
});

test('a note on words that are gone is refused', async (t) => {
  const { text, open } = await setUp(t);
  const ana = await open('Ana');
  const anchor = anchorAt(ana.document, text, { from: 4, to: 14 });
  ana.text(text).delete(4, 10);
  const outcome = await ana.changeAnnotation({ op: 'annotate', id: 'late', anchor, note: 'Too late' });
  assert.ok(!outcome.done);
  assert.ok(!(await ana.changeAnnotation({ op: 'resolve', id: 'missing', resolved: true })).done);
});

test('a note made offline on new words, or whose reply is lost, is added once', async (t) => {
  let fail = false;
  const { draft, store, text, open } = await setUp(t, {
    afterStep: (step) => { if (fail && step === 'annotation:committed') { fail = false; throw new Error('The reply was lost.'); } },
  });
  const ana = await open('Ana');
  ana.disconnect();
  await until(() => !ana.online, 'Ana is offline');
  ana.text(text).insert(0, 'Thick new ');
  const adding = annotate(ana, text, 'new Fog');
  await pause(100);
  fail = true;
  ana.connect();
  const id = await adding;
  assert.equal(see(ana, id).words, 'new Fog');
  const { annotations } = await store.load(draft);
  assert.equal(annotations.length, 1);
  assert.equal(ana.text(annotations[0]!.body).toString(), 'Too slow?');
});

test('random edits, undos, notes, and faults leave everyone seeing the same notes', async (t) => {
  let faulty = true;
  const { draft, store, text, open } = await setUp(t, {
    afterStep: (step) => { if (faulty && step.endsWith(':committed') && Math.random() < 0.03) throw new Error('The reply was lost.'); },
  });
  const clients = await Promise.all(['Ana', 'Ben', 'Cy'].map(open));
  const random = (limit: number) => Math.floor(Math.random() * limit);
  const requests: Promise<unknown>[] = [];
  const finish = Date.now() + 6000;
  let [edits, undos, drops] = [0, 0, 0];
  await Promise.all(clients.map(async (client) => {
    while (Date.now() < finish) {
      const target = client.text(text);
      const roll = Math.random();
      const from = random(target.length);
      if (roll < 0.5) target.insert(from, 'some words ');
      else if (roll < 0.75) target.delete(from, Math.min(target.length - from, random(25)));
      else if (roll < 0.85) { client.undo(text); undos++; }
      else if (roll < 0.95 && target.length > 20) requests.push(client.annotate(text, { from: random(10), to: 11 + random(9) }, 'note'));
      else if (roll < 0.97) { client.dropConnection(); drops++; }
      edits++;
      await pause(Math.random() * 25);
    }
  }));
  faulty = false;
  await Promise.all(requests);
  const { annotationRevision } = await store.load(draft);
  await until(async () => clients.every((client) => client.saved && client.online)
    && new Set(clients.map((client) => client.text(text).toString())).size === 1
    && new Set(clients.map((client) => JSON.stringify(client.annotations))).size === 1
    && (await store.load(draft)).annotationRevision >= annotationRevision, 'everyone agrees', 30_000);

  // A version, built from the store alone, puts each note where the authors see it.
  const { annotations } = await store.loadVersion(await store.createVersion(draft, 'Ana'));
  assert.deepEqual(new Map(annotations.map(({ id, range }) => [id, range])),
    new Map(clients[0]!.annotations.map(({ id, range }) => [id, range])));
  const live = annotations.filter(({ range }) => range).length;
  t.diagnostic(`${edits} actions, ${undos} undos, ${drops} dropped connections, ${annotations.length} notes, ${live} attached`);
});
