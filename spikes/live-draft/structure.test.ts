import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import * as Y from 'yjs';
import { DraftClient } from './client.ts';
import { Database } from './database.ts';
import { encode } from './messages.ts';
import { startServer } from './server.ts';
import { DraftStore } from './store.ts';
import type { StoreOptions } from './store.ts';
import type { Change, Outcome, Reason } from './structure.ts';
import { earnest, pause, until, wordsOf } from './test-support.ts';
import { assertValidDraft, indexTree } from './tree.ts';
import type { Node } from './tree.ts';

/** Stage 3: changing the tree of a real project while people type. */

let database: Database;
before(async () => { database = await Database.create(); });
after(async () => { await database.remove(); });
console.error = () => undefined;

let drafts = 0;

async function setUp(t: TestContext, options?: StoreOptions) {
  const draft = `structure-${++drafts}`;
  const store = new DraftStore(database.url, options);
  await store.createTables();
  const { tree, texts } = await earnest();
  await store.createDraft(draft, tree, texts);
  const server = await startServer(store);
  const clients: DraftClient[] = [];
  t.after(async () => {
    for (const client of clients) client.destroy();
    await server.stop();
    await store.close();
  });
  const open = async (author: string) => {
    const client = new DraftClient({ url: server.url, draft, author, saveDelay: 5 });
    clients.push(client);
    await until(() => client.tree !== undefined && client.provider.synced, `${author} has the draft`);
    return client;
  };
  return { draft, store, server, open };
}

const member = (client: DraftClient, address: string): Node => {
  const entry = [...indexTree(client.tree!).values()].find((item) => item.address === address);
  assert.ok(entry, `Nothing at ${address}.`);
  return entry.node;
};
const addressOf = (client: DraftClient, node: string) => indexTree(client.tree!).get(node)?.address;
const acts = (client: DraftClient) => member(client, 'script').acts as Node[];
const scenes = (client: DraftClient, act: number) => acts(client)[act]!.scenes as Node[];
const ids = (nodes: readonly Node[]) => nodes.map((node) => node.$id);
const textOf = (node: Node, field: string) => (node[field] as { $text: string }).$text;
const sceneTo = (client: DraftClient, act: number, following: string | null) =>
  ({ parent: acts(client)[act]!.$id, field: 'scenes', after: following });
const done = (outcome: Outcome) => {
  assert.ok(outcome.done, JSON.stringify(outcome));
  return outcome;
};
const refused = (outcome: Outcome, reason: Reason, by?: string) => {
  assert.ok(!outcome.done, `Expected ${reason}.`);
  assert.deepEqual([outcome.refusal.reason, outcome.refusal.by], [reason, by], outcome.refusal.message);
  return outcome.refusal;
};

/**
 * Two people ask at once: Ben's request is planned before he has seen Ana's
 * change, and arrives after it.
 */
async function race(t: TestContext, plan: (client: DraftClient) => [Change, Change]) {
  const { open, ...rest } = await setUp(t);
  const [ana, ben] = [await open('Ana'), await open('Ben')];
  const [first, second] = plan(ana);
  const [a, b] = await Promise.all([ana.change(first), (async () => { await pause(1); return ben.change(second); })()]);
  assert.ok(ana.revision >= 2);
  return { ...rest, open, ana, ben, first: done(a), second: b };
}

test('the project survives being split into a tree and texts', async () => {
  const { tree, texts } = await earnest();
  assert.equal(texts.size, 223);
  assertValidDraft(tree, (id) => texts.get(id)!);
  assert.ok(!JSON.stringify(tree).includes('Algernon Moncrieff'));
});

test('two unrelated changes at once are both made', async (t) => {
  const { ana, ben, second } = await race(t, (client) => [
    { op: 'rename', node: scenes(client, 0)[1]!.$id, slug: 'the-cigarette-case' },
    { op: 'move', node: scenes(client, 2)[3]!.$id, to: sceneTo(client, 1, scenes(client, 1)[0]!.$id) },
  ]);
  done(second);
  await until(() => ana.revision === 3 && ben.revision === 3, 'both have both changes');
  assert.deepEqual(ana.tree, ben.tree);
  assert.equal(scenes(ana, 0)[1]!.$slug, 'the-cigarette-case');
  assert.equal(scenes(ana, 1)[1]!.$id, (second as { node: string }).node);
});

test('one person moves a scene while another renames it, and both are done', async (t) => {
  const { second } = await race(t, (client) => {
    const node = scenes(client, 0)[1]!.$id;
    return [{ op: 'move', node, to: sceneTo(client, 1, null) }, { op: 'rename', node, slug: 'the-cigarette-case' }];
  });
  done(second);
});

test('moving or renaming what someone else just moved or renamed is refused', async (t) => {
  await t.test('move', async (inner) => {
    const { second } = await race(inner, (client) => {
      const node = scenes(client, 0)[1]!.$id;
      return [{ op: 'move', node, to: sceneTo(client, 1, null) }, { op: 'move', node, to: sceneTo(client, 2, null) }];
    });
    refused(second, 'moved', 'Ana');
  });
  await t.test('rename', async (inner) => {
    const { second } = await race(inner, (client) => {
      const node = scenes(client, 0)[1]!.$id;
      return [{ op: 'rename', node, slug: 'one-name' }, { op: 'rename', node, slug: 'another-name' }];
    });
    refused(second, 'renamed', 'Ana');
  });
});

test('following a neighbor that was just moved or deleted is refused', async (t) => {
  for (const op of ['move', 'remove'] as const) {
    await t.test(op, async (inner) => {
      const { second } = await race(inner, (client) => {
        const [neighbor, node] = [scenes(client, 0)[4]!.$id, scenes(client, 0)[1]!.$id];
        return [
          // Moved within the same act, so it is still there but not where Ben saw it.
          op === 'move' ? { op, node: neighbor, to: sceneTo(client, 0, null) } : { op, node: neighbor },
          { op: 'move', node, to: sceneTo(client, 0, neighbor) },
        ];
      });
      refused(second, 'neighbor', 'Ana');
    });
  }
});

test('moving into an act that was just deleted is refused, with an offer to restore it', async (t) => {
  const { ben, second } = await race(t, (client) => [
    { op: 'remove', node: acts(client)[1]!.$id },
    { op: 'move', node: scenes(client, 0)[1]!.$id, to: sceneTo(client, 1, null) },
  ]);
  const { restore } = refused(second, 'destination', 'Ana');
  done(await ben.change({ op: 'restore', node: restore! }));
  assert.equal(acts(ben)[1]!.$id, restore);
});

test('changing something that was just deleted is refused, with an offer to restore it', async (t) => {
  const { first, second } = await race(t, (client) => [
    { op: 'remove', node: scenes(client, 0)[1]!.$id },
    { op: 'rename', node: scenes(client, 0)[1]!.$id, slug: 'a-name' },
  ]);
  assert.equal(refused(second, 'deleted', 'Ana').restore, first.node);
});

test('deleting an act that just gained a scene asks first', async (t) => {
  const { ben, second } = await race(t, (client) => [
    { op: 'insert', to: sceneTo(client, 1, null), texts: { title: 'The Garden' } },
    { op: 'remove', node: acts(client)[1]!.$id },
  ]);
  refused(second, 'changed-inside', 'Ana');
  done(await ben.change({ op: 'remove', node: acts(ben)[1]!.$id, confirmed: true }));
  assert.equal(acts(ben).length, 2);
});

test('deleting a scene where someone else is typing asks first, but not where you are', async (t) => {
  const { open } = await setUp(t);
  const [ana, ben] = [await open('Ana'), await open('Ben')];
  const scene = scenes(ana, 0)[1]!;
  const beat = (scene.beats as Node[])[0]!;
  ben.text(textOf(beat, 'text')).insert(0, 'Ben ');
  await until(() => ben.saved, 'Ben is saved');
  refused(await ana.change({ op: 'remove', node: scene.$id }), 'typing', 'Ben');
  done(await ben.change({ op: 'remove', node: scene.$id }));
});

test('new scenes arrive with their texts, and slugs that clash are changed', async (t) => {
  const { draft, store, open } = await setUp(t);
  const [ana, ben] = [await open('Ana'), await open('Ben')];
  const last = scenes(ana, 0).at(-1)!.$id;
  const slugs: string[] = [];
  for (const texts of [{ title: 'The Garden', text: 'Fog.' }, { title: 'The Garden' }, {}, {}]) {
    const { node } = done(await ana.change({ op: 'insert', to: sceneTo(ana, 0, last), texts }));
    slugs.push(indexTree(ana.tree!).get(node)!.node.$slug!);
  }
  assert.deepEqual(slugs, ['the-garden', 'the-garden-2', 'new-scene', 'new-scene-2']);
  await until(() => ben.revision === ana.revision, 'Ben has the tree');
  const garden = member(ben, 'script/acts/act-i/scenes/the-garden');
  await until(() => ben.text(textOf(garden, 'text')).toString() === 'Fog.', 'Ben has the text');
  // Moving a scene next to one with the same slug is not refused either.
  const { node } = done(await ana.change({ op: 'insert', to: sceneTo(ana, 1, null), texts: { title: 'The Garden' } }));
  done(await ana.change({ op: 'move', node, to: sceneTo(ana, 0, null) }));
  assert.equal(scenes(ana, 0)[0]!.$slug, 'the-garden-3');
  const stored = await store.load(draft);
  const document = new Y.Doc();
  stored.updates.forEach((update) => Y.applyUpdate(document, update));
  assertValidDraft(stored.tree, (id) => document.getText(id).toString());
});

test('someone typing in a scene is not disturbed when it is moved and renamed', async (t) => {
  const { open } = await setUp(t);
  const [ana, ben] = [await open('Ana'), await open('Ben')];
  const scene = scenes(ben, 0)[1]!;
  const text = ben.text(textOf(scene, 'text'));
  const original = text.toString();
  const cursor = Y.createRelativePositionFromTypeIndex(text, 100);
  const typed: string[] = [];
  let stop = false;
  const typing = (async () => {
    for (let step = 0; !stop; step++) {
      const at = Y.createAbsolutePositionFromRelativePosition(cursor, ben.document)!.index;
      typed.push(`b${step} `);
      text.insert(at, `b${step} `);
      await pause(2);
    }
  })();
  for (let round = 0; round < 10; round++) {
    done(await ana.change({ op: 'move', node: scene.$id, to: sceneTo(ana, round % 3, null) }));
    done(await ana.change({ op: 'rename', node: scene.$id, slug: `name-${round}` }));
  }
  stop = true;
  await typing;
  await until(() => ben.saved && ben.revision === ana.revision, 'all is saved');
  assert.equal(text.toString(), original.slice(0, 100) + typed.join('') + original.slice(100));
  await until(() => ana.text(textOf(scene, 'text')).toString() === text.toString(), 'Ana has the same text');
});

test('a deleted scene keeps what is typed in it, and restoring brings all of it back', async (t) => {
  const { draft, store, open } = await setUp(t);
  const [ana, ben] = [await open('Ana'), await open('Ben')];
  const before = ids(scenes(ana, 0));
  const scene = scenes(ana, 0)[1]!;
  const text = textOf(scene, 'text');
  ben.text(text).insert(0, 'before ');
  await until(() => ben.saved, 'Ben is saved');
  done(await ana.change({ op: 'remove', node: scene.$id, confirmed: true }));
  await until(() => addressOf(ben, scene.$id) === undefined, 'Ben sees that it was deleted');
  ben.text(text).insert(0, 'after ');
  await until(() => ben.saved, 'typing in a deleted scene is saved');
  assert.deepEqual(await store.deleted(draft), [scene.$id]);

  // Both press Restore.
  const [a, b] = await Promise.all([ana.change({ op: 'restore', node: scene.$id }), ben.change({ op: 'restore', node: scene.$id })]);
  assert.deepEqual([done(a).revision, done(b).revision], [3, 3]);
  await until(() => ana.revision === 3 && ben.revision === 3, 'both have it back');
  assert.deepEqual(ids(scenes(ana, 0)), before);
  assert.deepEqual(scenes(ana, 0)[1], scene);
  assert.ok(ana.text(text).toString().startsWith('after before '));
  assert.deepEqual(await store.deleted(draft), []);
  // The state before the deletion became a version.
  const [version] = await store.versions(draft);
  assert.ok((await store.loadVersion(version!)).texts.get(text)!.startsWith('before '));
});

test('restoring copes when the surroundings have changed', async (t) => {
  const { open } = await setUp(t);
  const ana = await open('Ana');
  const [first, scene, third] = scenes(ana, 0) as [Node, Node, Node];
  const remove = async (node: string) => done(await ana.change({ op: 'remove', node }));
  const restore = (node: string) => ana.change({ op: 'restore', node });

  // Its neighbor moved away: it goes to the end.
  await remove(scene.$id);
  done(await ana.change({ op: 'move', node: first.$id, to: sceneTo(ana, 2, null) }));
  done(await restore(scene.$id));
  assert.equal(scenes(ana, 0).at(-1)!.$id, scene.$id);

  // Its slug was taken.
  await remove(scene.$id);
  done(await ana.change({ op: 'rename', node: third.$id, slug: scene.$slug! }));
  done(await restore(scene.$id));
  assert.equal(scenes(ana, 0).at(-1)!.$slug, `${scene.$slug}-2`);

  // Its act is gone: restore the act first, or choose another place.
  const act = acts(ana)[0]!.$id;
  await remove(scene.$id);
  await remove(act);
  assert.equal(refused(await restore(scene.$id), 'destination', 'Ana').restore, act);
  done(await ana.change({ op: 'restore', node: scene.$id, to: { parent: acts(ana)[0]!.$id, field: 'scenes', after: null } }));
  assert.equal(scenes(ana, 0)[0]!.$id, scene.$id);
  // It was deleted with its act, so it cannot come back alone.
  assert.equal(refused(await restore(third.$id), 'deleted').restore, act);
  done(await restore(act));
  assert.equal(acts(ana)[0]!.$id, act);
});

test('a client that missed changes gets the latest tree when it reconnects', async (t) => {
  const { open } = await setUp(t);
  const [ana, ben] = [await open('Ana'), await open('Ben')];
  ben.disconnect();
  await until(() => !ben.online, 'Ben is offline');
  await assert.rejects(ben.change({ op: 'remove', node: scenes(ben, 0)[0]!.$id }), /Not connected/);
  for (let round = 0; round < 3; round++) {
    done(await ana.change({ op: 'move', node: scenes(ana, 0)[0]!.$id, to: sceneTo(ana, 1, null) }));
  }
  assert.equal(ben.revision, 1);
  ben.connect();
  await until(() => ben.revision === 4, 'Ben catches up');
  assert.deepEqual(ben.tree, ana.tree);
});

test('a client ignores a tree that is older than its own', async (t) => {
  const { open } = await setUp(t);
  const ana = await open('Ana');
  const old = ana.tree!;
  done(await ana.change({ op: 'move', node: scenes(ana, 0)[0]!.$id, to: sceneTo(ana, 1, null) }));
  const current = ana.tree;
  // One server always sends trees in order, but several would not.
  ana.provider.receiveStateless(encode({ type: 'tree', revision: 1, tree: old, deleted: [] }));
  assert.deepEqual([ana.revision, ana.tree], [2, current]);
});

test('a request whose answer was lost is asked again and done once', async (t) => {
  let lose: (() => void) | undefined;
  const { draft, store, open } = await setUp(t, { afterStep: (step) => { if (step === 'change:committed') lose?.(); } });
  const ana = await open('Ana');
  const count = scenes(ana, 0).length;
  lose = () => { lose = undefined; ana.dropConnection(); };
  const { revision } = done(await ana.change({ op: 'insert', to: sceneTo(ana, 0, null) }));
  assert.equal(revision, 2);
  assert.equal(scenes(ana, 0).length, count + 1);
  assert.equal((await store.load(draft)).revision, 2);
});

test('a change that is stored but reported as failed still reaches everyone', async (t) => {
  let fail = true;
  const { open } = await setUp(t, {
    afterStep: (step) => { if (fail && step === 'change:committed') { fail = false; throw new Error('The reply was lost.'); } },
  });
  const [ana, ben] = [await open('Ana'), await open('Ben')];
  const { node } = done(await ana.change({ op: 'insert', to: sceneTo(ana, 0, null), texts: { title: 'The Garden' } }));
  await until(() => ben.revision === 2, 'Ben has the tree');
  const { $text } = indexTree(ben.tree!).get(node)!.node.title as { $text: string };
  await until(() => ben.text($text).toString() === 'The Garden', 'Ben has the title');
});

test('restoring a version brings back its tree, and refuses changes planned before it', async (t) => {
  const { draft, store, server, open } = await setUp(t);
  const [ana, ben] = [await open('Ana'), await open('Ben')];
  const original = ana.tree;
  const version = await store.createVersion(draft, 'Ana');
  done(await ana.change({ op: 'remove', node: acts(ana)[2]!.$id }));
  await until(() => ben.revision === 2, 'Ben has the tree');
  const plan: Change = { op: 'move', node: scenes(ben, 0)[0]!.$id, to: sceneTo(ben, 1, null) };
  const [, outcome] = await Promise.all([server.restore(draft, version, 'Ana'), ben.change(plan)]);
  refused(outcome, 'replaced', 'Ana');
  await until(() => ana.revision === 3 && ben.revision === 3, 'both have the restored tree');
  assert.deepEqual(ana.tree, original);
});

test('random typing and tree changes, with faults, leave everyone with the same valid draft', async (t) => {
  let faulty = true;
  let faults = 0;
  const { draft, store, open } = await setUp(t, {
    afterStep: (step) => {
      if (faulty && step.endsWith(':committed') && Math.random() < 0.02) { faults++; throw new Error('Stored, but the reply was lost.'); }
    },
  });
  const clients = await Promise.all(['Ana', 'Ben', 'Cy'].map(open));
  const pick = <T>(items: readonly T[]): T => items[Math.floor(Math.random() * items.length)]!;
  const outcomes = new Map<string, number>();
  const typed = new Map<string, string[]>();
  let changes = 0;

  const randomChange = async (client: DraftClient): Promise<Change> => {
    const entries = [...indexTree(client.tree!).values()];
    const members = entries.filter((entry) => ['scene', 'beat'].includes(entry.type) || (entry.type === 'act' && Math.random() < 0.1));
    const { node, type } = pick(members);
    const field = { act: 'acts', scene: 'scenes', beat: 'beats' }[type]!;
    const parent = pick(entries.filter((entry) => Array.isArray(entry.node[field]))).node;
    const siblings = (parent[field] as Node[]).filter((item) => item.$id !== node.$id);
    const to = { parent: parent.$id, field, after: siblings.length && Math.random() < 0.8 ? pick(siblings).$id : null };
    const roll = Math.random();
    if (roll < 0.4) return { op: 'move', node: node.$id, to };
    if (roll < 0.6) return { op: 'insert', to, texts: { text: 'new ' } };
    if (roll < 0.7) return { op: 'rename', node: node.$id, slug: `name-${Math.floor(Math.random() * 40)}` };
    const deleted = await store.deleted(draft);
    if (roll < 0.85 && deleted.length) return { op: 'restore', node: pick(deleted) };
    return { op: 'remove', node: node.$id, confirmed: Math.random() < 0.5 };
  };
  const finish = Date.now() + 8000;
  await Promise.all(clients.flatMap((client, author) => [
    (async () => {
      for (let step = 0; Date.now() < finish; step++) {
        const entries = [...indexTree(client.tree!).values()].filter((entry) => entry.node.text);
        const id = textOf(pick(entries).node, 'text');
        const word = `w${author}x${step}`;
        client.text(id).insert(0, `${word} `);
        typed.set(id, [...typed.get(id) ?? [], word]);
        if (Math.random() < 0.01) { faults++; client.dropConnection(); }
        await pause(Math.random() * 20);
      }
    })(),
    (async () => {
      while (Date.now() < finish) {
        await until(() => client.online, 'it is connected');
        const outcome = await client.change(await randomChange(client)).catch(() => undefined);
        const result = !outcome ? 'offline' : outcome.done ? 'done' : outcome.refusal.reason;
        outcomes.set(result, (outcomes.get(result) ?? 0) + 1);
        changes++;
        await pause(Math.random() * 20);
      }
    })(),
  ]));
  faulty = false;
  await until(() => clients.every((client) => client.saved && client.online), 'everyone is saved', 30_000);

  const { tree, revision, updates } = await store.load(draft);
  const stored = new Y.Doc();
  updates.forEach((update) => Y.applyUpdate(stored, update));
  const read = (id: string) => stored.getText(id).toString();
  assertValidDraft(tree, read);
  await until(() => clients.every((client) => client.revision === revision
    && [...typed.keys()].every((id) => client.text(id).toString() === read(id))), 'everyone has the stored draft');
  for (const client of clients) assert.deepEqual(client.tree, tree);
  // Every word is still in the text it was typed in, even if its scene was deleted.
  for (const [id, words] of typed) {
    const present = new Set(wordsOf(read(id)));
    assert.deepEqual(words.filter((word) => !present.has(word)), []);
  }
  t.diagnostic(`${changes} requests: ${JSON.stringify(Object.fromEntries([...outcomes].sort()))}; ${[...typed.values()].flat().length} words, ${faults} faults`);
});
