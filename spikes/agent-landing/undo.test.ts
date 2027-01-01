import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import { merge } from '../../core/merge.ts';
import type { Conflict, Snapshot } from '../../core/merge.ts';
import { textsWithin } from '../../core/project.ts';
import { DraftClient } from './client.ts';
import { Database } from './database.ts';
import { startServer } from './server.ts';
import { DraftStore } from './store.ts';
import type { StoreOptions } from './store.ts';
import {
  annotate, check, earnest, pause, placeAt, randomEdit, randomFrom, replace, restructure, rewrite, slips, storedDocument, until, withUniqueWords, work, wordsOf,
} from './test-support.ts';
import { assertValidDraft } from './tree.ts';
import type { Node, Tree } from './tree.ts';

/** Stage 3: undoing an agent's work keeps what people have written since. */

let database: Database;
before(async () => { database = await Database.create(); });
after(async () => { await database.remove(); });
console.error = () => undefined;

type Json = any;
const start = await earnest();
const acts = (start.tree as Json).script.acts as Json[];
const [first, second] = acts[0].scenes as Json[];
const lines: string = first.text.$text;
const speech = 'I’m sorry for that, for your sake.';
const rewritten = 'That’s a pity, for you.';
let drafts = 0;

const scenes = (tree: Tree, act = 0) => ((tree as Json).script.acts[act].scenes as Node[]).map((node) => node.$id);
const move = (snapshot: Snapshot, node: string, act: number) =>
  restructure(snapshot, { op: 'move', node, to: { parent: acts[act].$id, field: 'scenes', after: null } });
const insert = (snapshot: Snapshot, title: string) =>
  restructure(snapshot, { op: 'insert', to: { parent: acts[0].$id, field: 'scenes', after: null }, texts: { title } });

async function setUp(t: TestContext, options?: StoreOptions) {
  const draft = `undo-${++drafts}`;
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
  const open = async (author: string) => {
    const client = new DraftClient({ url: server.url, draft, author });
    clients.push(client);
    await until(() => client.online && client.text(lines).length > 0, `${author} has the draft`);
    return client;
  };
  let requests = 0;
  const id = () => `request-${++requests}`;
  return {
    draft, store, server, open,
    land: async (change: (now: Snapshot) => Snapshot) => server.land(draft, { id: id(), work: await work(store, draft, change), author: 'Agent' }),
    undo: (landing: string, more: { redo?: boolean; text?: string } = {}) => server.undo(draft, { id: id(), landing, author: 'Ana', ...more }),
    choose: (landing: string, text: string) => server.choose(draft, { id: id(), landing, author: 'Ana', text }),
    /** Everyone has what is stored, and it is a valid project. */
    settled: async () => {
      await until(() => clients.every((client) => client.saved), 'everything is saved');
      const [stored, document] = [await store.load(draft), await storedDocument(store, draft)];
      const read = (text: string) => document.getText(text).toString();
      assertValidDraft(stored.tree, read);
      await until(() => clients.every((client) => client.revision === stored.revision && client.annotationRevision === stored.annotationRevision
        && [...textsWithin(stored.tree)].every((text) => client.text(text).toString() === read(text))), 'everyone has the same');
      return { ...stored, read };
    },
    now: async () => store.loadVersion(await store.createVersion(draft, 'service')),
  };
}

/** Types words into a text as an author would. */
function edit(client: DraftClient, text: string, find: string, insertion: string): void {
  const at = client.text(text).toString().indexOf(find);
  assert.ok(at >= 0, `"${find}" is there`);
  client.text(text).delete(at, find.length);
  client.text(text).insert(at, insertion);
}
const same = (actual: Snapshot, expected: Snapshot) => {
  assert.deepEqual(actual.tree, expected.tree);
  assert.deepEqual([...actual.texts], [...expected.texts]);
  const notes = ({ annotations }: Snapshot) => [...annotations].sort((a, b) => (a.id < b.id ? -1 : 1));
  assert.deepEqual(notes(actual), notes(expected));
};

/** Touches everything an agent can: words, the order of scenes, a new scene, a deleted one, and notes. */
const largeTurn = (now: Snapshot): Snapshot => {
  const changed = annotate(replace(replace(now, lines, speech, rewritten), lines, 'polite', 'proper'), lines, rewritten, 'Shorter.', 'agent-note');
  const resolved = { ...changed, annotations: changed.annotations.map((note) => (note.id !== 'agent-note' ? { ...note, resolved: true } : note)) };
  return insert(restructure(move(resolved, second.$id, 1), { op: 'remove', node: acts[2].scenes[0].$id }), 'The Garden');
};

test('undoing a turn puts everything back, and redoing it brings everything back', async (t) => {
  const { open, land, undo, settled, now } = await setUp(t);
  const ana = await open('Ana');
  await ana.annotate(lines, { from: ana.text(lines).toString().indexOf('polite'), to: ana.text(lines).toString().indexOf('polite') + 6 }, 'Too stiff?');
  const before = await now();
  const landing = await land(largeTurn);
  await settled();
  const landed = await now();
  assert.equal(ana.annotations.find(({ id }) => id !== 'agent-note')!.range, null, 'The note came off when its word was replaced.');
  assert.deepEqual((await undo(landing.request)).conflicts, []);
  await settled();
  same(await now(), before);
  assert.deepEqual(ana.annotations.map(({ words, resolved }) => [words, resolved]), [['polite', false]]);
  assert.deepEqual((await undo(landing.request, { redo: true })).conflicts, []);
  await settled();
  same(await now(), landed);
  assert.deepEqual((await undo(landing.request)).conflicts, []);
  await settled();
  same(await now(), before);
});

test('undo and redo keep what was written in between', async (t) => {
  const { open, land, undo, settled } = await setUp(t);
  const ana = await open('Ana');
  const landing = await land(largeTurn);
  await settled();
  edit(ana, lines, 'Yes, sir. [Hands', 'Yes, sir. Quite. [Hands');
  await until(() => ana.saved, 'Ana is saved');
  assert.deepEqual((await undo(landing.request)).conflicts, []);
  let { read } = await settled();
  assert.match(read(lines), /for your sake\.[^]*Quite\./);
  edit(ana, lines, 'cucumber', 'watercress');
  await until(() => ana.saved, 'Ana is saved');
  assert.deepEqual((await undo(landing.request, { redo: true })).conflicts, []);
  ({ read } = await settled());
  assert.match(read(lines), /for you\.[^]*watercress[^]*Quite\./);
});

test('pressing Undo twice, or two people at once, is the same as once', async (t) => {
  const { draft, server, open, land, undo, settled, now } = await setUp(t);
  const ana = await open('Ana');
  const before = await now();
  const { request } = await land(largeTurn);
  const landed = await now();
  await undo(request, { redo: true });
  same(await now(), landed);
  await Promise.all([undo(request), undo(request)]);
  await undo(request);
  await settled();
  same(await now(), before);
  await assert.rejects(undo('no such landing'), /No landing/);
  // The same request again, as after a lost reply, does nothing even if things have changed.
  const once = { id: 'once', landing: request, author: 'Ana', redo: true };
  const landing = await server.undo(draft, once);
  await undo(request);
  assert.deepEqual(await server.undo(draft, once), landing);
  await settled();
  same(await now(), before);
  assert.ok(ana.saved);
});

test('words of the agent\'s that an author changed stay, and the author can choose the old ones', async (t) => {
  const { open, land, undo, choose, settled, now } = await setUp(t);
  const ana = await open('Ana');
  const { request } = await land((now) => replace(replace(now, lines, speech, rewritten), lines, 'polite', 'proper'));
  await settled();
  edit(ana, lines, 'a pity', 'a great pity');
  await until(() => ana.saved, 'Ana is saved');
  const undone = await undo(request);
  const [conflict] = undone.conflicts as Extract<Conflict, { kind: 'text' }>[];
  assert.equal(undone.conflicts.length, 1);
  assert.match(conflict!.parts[0]!.draft, /a great pity/);
  assert.match(conflict!.parts[0]!.incoming, /sorry for that/);
  assert.match((await settled()).read(lines), /polite[^]*a great pity/);
  edit(ana, lines, 'Morning-room', 'A sunny drawing-room'); // Writing more elsewhere does not get in the way.
  await until(() => ana.saved, 'Ana is saved');
  await now(); // A newer version must not matter either.
  assert.deepEqual((await choose(undone.request, lines)).conflicts, []);
  const { read } = await settled();
  assert.equal(read(lines), start.texts.get(lines)!.replace('Morning-room', 'A sunny drawing-room'));
  await assert.rejects(choose(request, lines), /no such conflict/);
});

test('a scene that the agent added stays if someone has written in it', async (t) => {
  const { open, land, undo, settled, now } = await setUp(t);
  const ana = await open('Ana');
  const { request } = await land((from) => insert(insert(from, 'The Garden'), 'The Library'));
  await until(() => scenes(ana.tree!).length === 12, 'Ana has the scenes');
  const [library, garden] = (ana.tree as Json).script.acts[0].scenes as Json[];
  ana.text(garden.text.$text).insert(0, 'Roses.');
  await until(() => ana.saved, 'Ana is saved');
  assert.deepEqual((await undo(request)).conflicts, [{ kind: 'kept', node: garden.$id }]);
  const { tree } = await settled();
  assert.deepEqual(scenes(tree), [garden.$id, ...scenes(start.tree)]);
  assert.equal((await now()).texts.get(garden.text.$text), 'Roses.');
  assert.ok(library);
});

test('a scene that the agent deleted comes back with what was written in it since', async (t) => {
  const { open, land, undo, settled } = await setUp(t);
  const ana = await open('Ana');
  const { request } = await land((now) => restructure(now, { op: 'remove', node: first.$id }));
  await until(() => ana.deleted.length === 1, 'Ana is told');
  ana.text(lines).insert(0, 'Still writing here. ');
  await until(() => ana.saved, 'Ana is saved');
  assert.deepEqual((await undo(request)).conflicts, []);
  const { tree, read, deleted } = await settled();
  assert.equal(scenes(tree)[0], first.$id);
  assert.match(read(lines), /^Still writing here\. Morning-room/);
  assert.deepEqual(deleted, []);
});

test('an author who already put a scene back does not get in the way', async (t) => {
  const { open, land, undo, settled } = await setUp(t);
  const ana = await open('Ana');
  const { request } = await land((now) => restructure(replace(now, second.title.$text, start.texts.get(second.title.$text)!, 'Tea'), { op: 'remove', node: first.$id }));
  await until(() => ana.deleted.length === 1, 'Ana is told');
  assert.ok((await ana.change({ op: 'restore', node: first.$id })).done);
  assert.deepEqual((await undo(request)).conflicts, []);
  const { tree, read } = await settled();
  assert.deepEqual(tree, start.tree);
  assert.equal(read(second.title.$text), start.texts.get(second.title.$text));
});

test('one text can be undone alone, and then the rest', async (t) => {
  const { open, land, undo, settled, now } = await setUp(t);
  const ana = await open('Ana');
  const title: string = second.title.$text;
  const polite = ana.text(lines).toString().indexOf('polite');
  await ana.annotate(lines, { from: polite, to: polite + 6 }, 'Too stiff?');
  const before = await now();
  const { request } = await land((from) => largeTurn(replace(from, title, start.texts.get(title)!, 'Tea')));
  const landed = await now();
  assert.deepEqual((await undo(request, { text: lines })).conflicts, []);
  let state = await settled();
  assert.deepEqual([state.read(lines), state.read(title)], [before.texts.get(lines), 'Tea']);
  assert.deepEqual(state.tree, landed.tree);
  assert.ok(ana.annotations.some(({ words }) => words === 'polite'), 'The note is back on its word.');
  await undo(request, { text: lines, redo: true });
  assert.equal((await settled()).read(lines), landed.texts.get(lines));
  await undo(request, { text: lines });
  assert.deepEqual((await undo(request)).conflicts, []);
  await settled();
  same(await now(), before);
  await undo(request, { text: title, redo: true });
  state = await settled();
  assert.deepEqual([state.read(lines), state.read(title)], [before.texts.get(lines), 'Tea']);
  const [added] = (landed.tree as Json).script.acts[0].scenes as Json[];
  for (const { title: whole } of [added, acts[2].scenes[0]]) await assert.rejects(undo(request, { text: whole.$text }), /cannot be undone alone/);
});

test('two agents\' turns can be undone in either order', async (t) => {
  for (const order of [[0, 1], [1, 0]]) {
    const { open, land, undo, settled, now } = await setUp(t);
    await open('Ana');
    const before = await now();
    const turns = [await land(largeTurn), await land((from) => move(replace(from, lines, 'cucumber', 'watercress'), first.$id, 2))];
    for (const turn of order) assert.deepEqual((await undo(turns[turn]!.request)).conflicts, []);
    await settled();
    same(await now(), before);
  }
});

test('a turn that a later one built on can be undone once that one is', async (t) => {
  const { open, land, undo, settled, now } = await setUp(t);
  await open('Ana');
  const before = await now();
  const one = await land((from) => replace(from, lines, speech, rewritten));
  const two = await land((from) => replace(from, lines, 'a pity', 'a great pity'));
  const { conflicts } = await undo(one.request);
  assert.deepEqual(conflicts.map(({ kind }) => kind), ['text']);
  assert.match((await settled()).read(lines), /a great pity/);
  await undo(two.request);
  assert.deepEqual((await undo(one.request)).conflicts, []);
  await settled();
  same(await now(), before);
});

test('people go on typing while a turn is undone and redone, over and over', async (t) => {
  const { open, land, undo, settled } = await setUp(t);
  const authors = [await open('za'), await open('zb')];
  const typed: string[] = [];
  let running = true;
  const typing = authors.map(async (client, who) => {
    for (let step = 0; running; step++) {
      const text = client.text(lines);
      const word = `z${'ab'[who]}q${step}q`;
      const gaps = [...text.toString().matchAll(/\s/g)].map(({ index }) => index + 1);
      let place = placeAt(text, gaps[Math.floor(Math.random() * gaps.length)]!);
      for (const letter of `${word} `) {
        const at = place();
        text.insert(at, letter);
        place = placeAt(text, at + 1);
        await pause(Math.random() * 20);
      }
      typed.push(word);
    }
  });
  const { request } = await land((now) => largeTurn(rewrite(now, lines, 0, 'Morning-room'.length, 'The garden')));
  let conflicts = 0;
  for (let round = 0; round < 20; round++) {
    await pause(Math.random() * 200);
    conflicts += (await undo(request, { redo: round % 2 === 1 })).conflicts.length;
  }
  running = false;
  await Promise.all(typing);
  const words = new Set(wordsOf((await settled()).read(lines)));
  assert.deepEqual(typed.filter((word) => !words.has(word)), []);
  t.diagnostic(`${typed.length} words, ${conflicts} conflicts`);
});

test('random turns and edits, undone and redone in any order', (t) => {
  const rounds = Number(process.env.ROUNDS ?? 150);
  const totals = { undos: 0, conflicts: 0 };
  for (let seed = 1; seed <= rounds; seed++) {
    const random = randomFrom(seed);
    let count = 0;
    const change = (snapshot: Snapshot, name: string, edits: number) => {
      for (let done = 0; done < edits; done++) snapshot = randomEdit(snapshot, random, name, () => `${name}${count++}`);
      return snapshot;
    };
    try {
      const extra = [acts[1], acts[2], ...acts[0].scenes.slice(2)] as Node[];
      let now = withUniqueWords(extra.reduce<Snapshot>((snapshot, { $id: node }) => restructure(snapshot, { op: 'remove', node }), start));
      const step = (base: Snapshot, incoming: Snapshot) => {
        const merged = merge(base, now, incoming);
        assertValidDraft(merged.tree, (text) => merged.texts.get(text)!);
        check(base, now, incoming, merged);
        const landing = { before: now, after: merged as Snapshot };
        now = merged;
        totals.conflicts += merged.conflicts.length;
        return landing;
      };
      const turns: { before: Snapshot; after: Snapshot; undone?: boolean }[] = [];
      for (let turn = 0; turn < 3; turn++) {
        const base = now;
        now = change(now, 'ana', random.below(6));
        turns.push(step(base, change(base, `agent${turn}x`, 1 + random.below(12))));
      }
      for (let undo = 0; undo < 8; undo++) {
        now = change(now, 'ben', random.below(4));
        const turn = random.pick(turns);
        turn.undone = !turn.undone;
        if (turn.undone) step(turn.after, turn.before);
        else step(turn.before, turn.after);
        totals.undos++;
      }
    } catch (error) {
      throw new Error(`Seed ${seed}: ${(error as Error).message}`, { cause: error });
    }
  }
  // Only when agents' words sit side by side, and are undone and redone in different orders.
  assert.ok(slips.left <= Math.ceil(rounds / 100));
  t.diagnostic(`${rounds} rounds, ${JSON.stringify({ ...totals, ...slips })}`);
});
