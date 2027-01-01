import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Snapshot } from '../../core/merge.ts';
import { anchorAt, locate } from './anchors.ts';
import { DraftClient } from './client.ts';
import { Database } from './database.ts';
import { startServer } from './server.ts';
import { DraftStore } from './store.ts';
import type { StoreOptions } from './store.ts';
import { decide } from './structure.ts';
import { annotate, earnest, pause, replace, restructure, placeAt, rewrite, storedDocument, until, work, wordsOf } from './test-support.ts';
import { assertValidDraft, indexTree } from './tree.ts';
import type { Node, Tree } from './tree.ts';

/** Stage 2: an agent's work reaches a live draft while people type in it. */

let database: Database;
before(async () => { database = await Database.create(); });
after(async () => { await database.remove(); });
console.error = () => undefined;

type Json = any;
const start = await earnest();
const acts = (start.tree as Json).script.acts as Json[];
const [first, second] = acts[0].scenes as Json[];
const lines: string = first.text.$text;
let drafts = 0;

async function setUp(t: TestContext, options?: StoreOptions) {
  const draft = `land-${++drafts}`;
  const store = new DraftStore(database.url, options);
  await store.createTables();
  await store.createDraft(draft, start.tree, start.texts);
  const server = await startServer(store);
  const clients: DraftClient[] = [];
  t.after(async () => {
    clients.forEach((client) => client.destroy());
    await server.stop();
    await store.close();
  });
  const open = async (author: string, onTree?: (tree: Tree) => void) => {
    const client = new DraftClient({ url: server.url, draft, author, ...(onTree ? { onTree } : {}) });
    clients.push(client);
    await until(() => client.online && client.text(lines).length > 0, `${author} has the draft`);
    return client;
  };
  const land = async (change: (now: Snapshot) => Snapshot) =>
    server.land(draft, { id: crypto.randomUUID(), work: await work(store, draft, change), author: 'Agent' });
  /** Everyone has what is stored, and it is a valid project. */
  const settled = async () => {
    await until(() => clients.every((client) => client.saved), 'everything is saved');
    const [stored, document] = [await store.load(draft), await storedDocument(store, draft)];
    assertValidDraft(stored.tree, (text) => document.getText(text).toString());
    await until(() => clients.every((client) => client.revision === stored.revision && client.annotationRevision === stored.annotationRevision
      && [...start.texts.keys()].every((text) => client.text(text).toString() === document.getText(text).toString())), 'everyone has the same');
    for (const client of clients) assert.deepEqual(client.tree, stored.tree);
    return { ...stored, read: (text: string) => document.getText(text).toString() };
  };
  return { draft, store, server, open, land, settled };
}

const scenes = (tree: Tree, act = 0) => ((tree as Json).script.acts[act].scenes as Node[]).map((node) => node.$id);
const moveToSecondAct = (snapshot: Snapshot) => restructure(snapshot, { op: 'move', node: second.$id, to: { parent: acts[1].$id, field: 'scenes', after: null } });

test('work lands as one change, with a version before and after it', async (t) => {
  const { draft, store, open, land, settled } = await setUp(t);
  const trees: Tree[] = [];
  const [ana] = [await open('Ana', (tree) => trees.push(tree)), await open('Ben')];
  await ana.annotate(lines, { from: 0, to: 12 }, 'Set?');
  trees.length = 0;
  const { conflicts, before: from, after: to } = await land((now) => moveToSecondAct(restructure(
    annotate(replace(now, lines, 'polite to listen', 'proper to listen'), lines, 'proper', 'Better?', 'agent-note'),
    { op: 'insert', to: { parent: acts[0].$id, field: 'scenes', after: first.$id }, texts: { title: 'The Garden' } })));
  assert.deepEqual(conflicts, []);
  const { tree, read } = await settled();
  assert.match(read(lines), /proper to listen/);
  assert.equal(scenes(tree, 1)[0], second.$id);
  assert.deepEqual(trees, [tree], 'Ana saw no tree in between.');
  assert.deepEqual(ana.annotations.map(({ words }) => words).sort(), ['Morning-room', 'proper']);
  const [old, now] = [await store.loadVersion(from), await store.loadVersion(to)];
  assert.match(old.texts.get(lines)!, /polite to listen/);
  assert.deepEqual([now.parents[0], now.tree, now.texts.get(lines), now.annotations.length], [from, tree, read(lines), 2]);
  assert.equal(await store.createVersion(draft, 'service'), to, 'The version after it holds everything.');
});

test('landing the same work again changes nothing', async (t) => {
  const { draft, store, server, open, settled } = await setUp(t);
  await open('Ana');
  const request = { id: 'once', author: 'Agent', work: await work(store, draft, (now) => moveToSecondAct(replace(now, lines, 'polite', 'proper'))) };
  const landing = await server.land(draft, request);
  const { revision, read } = await settled();
  assert.deepEqual(await server.land(draft, request), landing);
  const again = await settled();
  assert.deepEqual([again.revision, again.read(lines)], [revision, read(lines)]);
  await assert.rejects(server.land(draft, { ...request, id: 'other', work: landing.after }), /No work/);
});

test('work that is stored but reported as failed still reaches everyone, once', async (t) => {
  for (const step of ['land:tree', 'land:committed']) {
    let failures = 0;
    const { open, land, settled } = await setUp(t, { afterStep: (at) => {
      if (at === step && failures++ < 2) throw new Error('The connection was lost.');
    } });
    const ana = await open('Ana');
    await ana.annotate(lines, { from: 0, to: 12 }, 'Set?');
    await land((now) => moveToSecondAct(annotate(replace(now, lines, 'polite', 'proper'), lines, 'proper', 'Better?', 'agent-note')));
    assert.ok(failures > 1);
    const { tree, read } = await settled();
    assert.equal(read(lines).match(/proper/g)?.length, 1);
    assert.equal(scenes(tree, 1)[0], second.$id);
    assert.equal(ana.annotations.length, 2);
  }
});

test('work that can never land is refused, and holds nobody up', async (t) => {
  const { draft, store, server, open, settled } = await setUp(t);
  const ana = await open('Ana');
  const broken = await work(store, draft, (now) => ({ ...now, tree: { ...now.tree, script: { ...(now.tree as Json).script, acts: [{ $id: 'x', $slug: 'Not a slug' }] } } }));
  await assert.rejects(server.land(draft, { id: 'broken', author: 'Agent', work: broken }), /cannot be merged into a valid project/);
  await assert.rejects(server.land(draft, { id: 'missing', author: 'Agent', work: 'not an ID' }), /invalid input syntax/);
  assert.ok((await ana.change({ op: 'remove', node: second.$id })).done);
  assert.equal(scenes((await settled()).tree).length, acts[0].scenes.length - 1);
});

test('an author who was moving the same scene is told that the agent moved it', async (t) => {
  const { draft, store, open, land } = await setUp(t);
  const ana = await open('Ana');
  const seen = ana.revision;
  await land(moveToSecondAct);
  const { outcome } = await store.changeTree(draft, 'Ana', {
    id: 'late', seen, change: { op: 'move', node: second.$id, to: { parent: acts[2].$id, field: 'scenes', after: null } },
  }, (situation) => decide({ op: 'move', node: second.$id, to: { parent: acts[2].$id, field: 'scenes', after: null } }, { ...situation, typing: () => undefined }));
  assert.ok(!outcome.done);
  assert.deepEqual([outcome.refusal.reason, outcome.refusal.by], ['moved', 'Agent']);
});

test('two agents that started together both land', async (t) => {
  const { draft, store, server, open, settled } = await setUp(t);
  await open('Ana');
  const [one, two] = [
    await work(store, draft, (now) => replace(now, lines, 'polite', 'proper')),
    await work(store, draft, (now) => moveToSecondAct(replace(now, lines, 'luxuriously', 'sparsely'))),
  ];
  const landings = await Promise.all([one, two].map((id) => server.land(draft, { id, work: id, author: 'Agent' })));
  assert.deepEqual(landings.map(({ conflicts }) => conflicts), [[], []]);
  const { tree, read } = await settled();
  assert.match(read(lines), /sparsely[^]*proper/);
  assert.equal(scenes(tree, 1)[0], second.$id);
});

test('what the agent deleted can be restored', async (t) => {
  const { open, land, settled } = await setUp(t);
  const ana = await open('Ana');
  const seen = ana.revision;
  const landing = land((now) => moveToSecondAct(restructure(now, { op: 'remove', node: first.$id })));
  await until(() => ana.revision > seen, 'the work has landed');
  await landing;
  assert.deepEqual(ana.deleted.map(({ node, author }) => [node, author]), [[first.$id, 'Agent']]);
  assert.ok((await ana.change({ op: 'restore', node: first.$id })).done);
  const { tree, read } = await settled();
  assert.equal(scenes(tree)[0], first.$id);
  assert.match(read(lines), /polite/);
});

test('someone\'s place in the text stays at the same words', async (t) => {
  const { open, land, settled } = await setUp(t);
  const ana = await open('Ana');
  const text = ana.text(lines).toString();
  const from = text.indexOf('cucumber');
  const selection = anchorAt(ana.document, lines, { from, to: from + 8 });
  await land((now) => rewrite(replace(now, lines, 'polite', 'proper'), lines, 0, 0, 'A long new opening direction.\n\n'));
  const { read } = await settled();
  const now = locate(ana.document, selection)!;
  assert.equal(read(lines).slice(now.from, now.to), 'cucumber');
  assert.notEqual(now.from, from);
});

test('work can land in a paragraph while someone types in it', async (t) => {
  const { open, land, settled } = await setUp(t);
  const ana = await open('Ana');
  let typed = '';
  const type = async (letters: number) => {
    for (let step = 0; step < letters; step++) {
      ana.text(lines).insert(ana.text(lines).toString().indexOf('think it polite'), 'x');
      typed += 'x';
      await pause(20);
    }
  };
  await type(5);
  const typing = type(30);
  await pause(100);
  const { conflicts } = await land((now) => replace(now, lines, 'to listen, sir', 'to hear, sir'));
  await typing;
  assert.deepEqual(conflicts, []);
  assert.match((await settled()).read(lines), new RegExp(`I didn’t ${typed}think it polite to hear, sir`));
});

test('a scene that someone goes on writing in when it is deleted keeps their words', async (t) => {
  const { draft, store, server, open, settled } = await setUp(t);
  const ana = await open('Ana');
  const id = await work(store, draft, (now) => restructure(now, { op: 'remove', node: first.$id }));
  const landing = server.land(draft, { id, work: id, author: 'Agent' });
  ana.text(lines).insert(0, 'Too late for the merge to see. ');
  assert.deepEqual((await landing).conflicts, []);
  await until(() => ana.deleted.length === 1, 'Ana is told');
  assert.ok((await ana.change({ op: 'restore', node: first.$id })).done);
  assert.match((await settled()).read(lines), /^Too late for the merge to see\. Morning-room/);
});

test('people type and drop their connections while one agent after another lands work around them', async (t) => {
  const { draft, store, server, open, settled } = await setUp(t);
  const names = ['za', 'zb', 'zc']; // No other word starts with z.
  const authors = await Promise.all(names.map((name) => open(name)));
  const texts = [first, second].flatMap(({ text, title, beats }: Json) => [text.$text, title.$text, ...beats.map((beat: Json) => beat.text.$text)]) as string[];
  const typed: string[] = [];
  let running = true;
  const typing = authors.map(async (client, who) => {
    for (let step = 0; running; step++) {
      const text = client.text(texts[Math.floor(Math.random() * texts.length)]!);
      const word = `${names[who]}q${step}q`;
      // One letter at a time, as someone would. Starting after a space keeps it out of a word that someone else is typing.
      const gaps = [...text.toString().matchAll(/\s/g)].map(({ index }) => index + 1);
      let place = placeAt(text, gaps[Math.floor(Math.random() * gaps.length)] ?? 0);
      for (const letter of `${word} `) {
        const at = place();
        text.insert(at, letter);
        place = placeAt(text, at + 1);
        await pause(Math.random() * 25);
      }
      typed.push(word);
      if (Math.random() < 0.03) client.dropConnection();
    }
  });
  const times: number[] = [];
  const counts = { landings: 0, conflicts: 0 };
  let next = 0;
  for (; counts.landings < Number(process.env.LANDINGS ?? 15); counts.landings++) {
    const base = await store.createVersion(draft, 'service');
    const change = (now: Snapshot) => {
      for (let edits = 0; edits < 6; edits++) {
        const text = texts[Math.floor(Math.random() * texts.length)]!;
        const old = now.texts.get(text)!;
        // Words, or whole paragraphs, that hold nothing an author has typed.
        const parts = [...old.matchAll(edits % 2 ? /[\p{L}\p{N}]+/gu : /[^\n]+(\n[^\n]+)*/g)].filter(([part]) => !/\bz/.test(part));
        const part = parts[Math.floor(Math.random() * parts.length)];
        if (part) now = rewrite(now, text, part.index, part.index + part[0].length, edits % 2 ? `agent${next++}` : `agent${next++} rewrote this paragraph, agent${next++}.`);
      }
      const order = scenes(now.tree);
      return restructure(now, { op: 'move', node: order[0]!, to: { parent: acts[0].$id, field: 'scenes', after: order[1]! } });
    };
    await pause(Math.random() * 400); // The agent works, and the authors go on.
    const id = await store.saveWork(draft, base, 'Agent', change(await store.loadVersion(base)));
    const asked = performance.now();
    const { conflicts } = await server.land(draft, { id, author: 'Agent', work: id });
    times.push(performance.now() - asked);
    counts.conflicts += conflicts.length;
  }
  running = false;
  await Promise.all(typing);
  const { tree, read } = await settled();
  const now = texts.flatMap((text) => wordsOf(read(text)));
  const found = new Set(now);
  assert.deepEqual(typed.filter((word) => !found.has(word)), [], 'Every word that was typed is there, in one piece.');
  assert.equal(indexTree(tree).size, indexTree(start.tree).size);
  times.sort((a, b) => a - b);
  t.diagnostic(`${typed.length} words, ${JSON.stringify(counts)}, landing took ${times[times.length >> 1]!.toFixed(0)} ms (longest ${times.at(-1)!.toFixed(0)} ms)`);
});
