import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import { HocuspocusProvider, HocuspocusProviderWebsocket } from '@hocuspocus/provider';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { DraftClient } from './client.ts';
import { Database } from './database.ts';
import { startServer } from './server.ts';
import { EditStore } from './store.ts';

/** Stage 1: an edit is shown as saved only once it is stored, whatever goes wrong. */

let database: Database;
before(async () => { database = await Database.create(); });
after(async () => { await database.remove(); });

// Hocuspocus logs each failed save; these tests cause many on purpose.
console.error = () => undefined;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function until(condition: () => boolean | Promise<boolean>, what: string, timeout = 15_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await condition())) {
    if (Date.now() > deadline) assert.fail(`Timed out waiting until ${what}.`);
    await pause(10);
  }
}

/** The real store, with faults on request and a record of what has been committed. */
class TestStore extends EditStore {
  readonly committed = new Y.Doc();
  commits = 0;
  delay = 0;
  beforeSave: (() => void | Promise<void>) | undefined;
  afterCommit: (() => void | Promise<void>) | undefined;

  override async save(draft: string, author: string, data: Uint8Array): Promise<void> {
    if (this.delay) await pause(this.delay);
    await this.beforeSave?.();
    await super.save(draft, author, data);
    Y.applyUpdate(this.committed, data.slice());
    this.commits++;
    await this.afterCommit?.();
  }
}

let drafts = 0;

async function setUp(t: TestContext) {
  const draft = `draft-${++drafts}`;
  const store = new TestStore(database.url);
  await store.createTables();
  const server = await startServer(store);
  const clients: DraftClient[] = [];
  const falselySaved: string[] = [];
  t.after(async () => {
    for (const client of clients) client.destroy();
    await server.stop();
    await store.close();
  });
  const open = (author: string, saveDelay = 20): DraftClient => {
    const client: DraftClient = new DraftClient({
      url: server.url, draft, author, saveDelay,
      // Every word this client can see must be stored at the moment it says "saved".
      onSaved: () => {
        const stored = new Set(store.committed.getText('scene').toString().split(' '));
        const missing = client.text('scene').toString().split(' ').filter((word) => !stored.has(word));
        if (missing.length) falselySaved.push(`${author}: ${missing.join(' ')}`);
      },
    });
    clients.push(client);
    return client;
  };
  /** What a server would load after a restart, read separately from the store under test. */
  const reload = async (): Promise<string> => {
    const document = new Y.Doc();
    for (const edit of await store.load(draft)) Y.applyUpdate(document, edit.data);
    return document.getText('scene').toString();
  };
  return { draft, store, server, open, reload, falselySaved };
}

const type = (client: DraftClient, words: string) => {
  const text = client.text('scene');
  text.insert(text.length, words);
};
const read = (client: DraftClient) => client.text('scene').toString();

test('an edit is confirmed, and shown to others, only after it is committed', async (t) => {
  const { store, open, reload, falselySaved } = await setUp(t);
  const [ana, ben] = [open('Ana'), open('Ben')];
  await until(() => ana.provider.synced && ben.provider.synced, 'both are connected');
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  let waiting = false;
  store.beforeSave = () => { waiting = true; return held; };
  type(ana, 'Fog ');
  await until(() => waiting, 'the save is waiting');
  await pause(100);
  assert.equal(ana.saved, false);
  assert.equal(read(ben), '');
  release();
  await until(() => ana.saved, 'the edit is confirmed');
  assert.equal(await reload(), 'Fog ');
  await until(() => read(ben) === 'Fog ', 'Ben sees it');
  assert.deepEqual(falselySaved, []);
});

test('each stored edit has its author and time', async (t) => {
  const { draft, store, open } = await setUp(t);
  const start = Date.now();
  const ana = open('Ana');
  type(ana, 'Fog ');
  await until(() => ana.saved, 'Ana is saved');
  const ben = open('Ben');
  await until(() => read(ben) === 'Fog ', 'Ben sees it');
  type(ben, 'rolls ');
  await until(() => ben.saved, 'Ben is saved');
  const edits = await store.load(draft);
  assert.deepEqual(edits.map((edit) => edit.author), ['Ana', 'Ben']);
  for (const { savedAt } of edits) assert.ok(Math.abs(savedAt.getTime() - start) < 10_000);
});

test('after failed saves, an edit is stored without the client restarting', async (t) => {
  const { store, open, reload, falselySaved } = await setUp(t);
  const ana = open('Ana');
  await until(() => ana.provider.synced, 'Ana is connected');
  let failures = 0;
  store.beforeSave = () => { failures++; throw new Error('Cannot save.'); };
  type(ana, 'Fog ');
  await until(() => failures >= 3, 'it has been tried again');
  type(ana, 'rolls ');
  await pause(100);
  assert.equal(ana.saved, false);
  store.beforeSave = undefined;
  await until(() => ana.saved, 'the edits are confirmed');
  assert.equal(await reload(), 'Fog rolls ');
  assert.deepEqual(falselySaved, []);
});

test('an edit whose confirmation was lost is sent again and appears once', async (t) => {
  const { store, open, reload, falselySaved } = await setUp(t);
  const ana = open('Ana');
  await until(() => ana.provider.synced, 'Ana is connected');
  store.afterCommit = () => {
    store.afterCommit = undefined;
    ana.dropConnection();
  };
  type(ana, 'Fog ');
  await until(() => store.commits === 1, 'the edit is committed');
  assert.equal(ana.saved, false);
  await until(() => ana.saved, 'the edit is confirmed');
  assert.equal(await reload(), 'Fog ');
  assert.equal(read(ana), 'Fog ');
  assert.deepEqual(falselySaved, []);
});

test('edits made while disconnected are not confirmed until all of them are stored', async (t) => {
  const { store, open, reload, falselySaved } = await setUp(t);
  const ana = open('Ana', 5);
  await until(() => ana.provider.synced, 'Ana is connected');
  store.delay = 50;
  ana.disconnect();
  await pause(50);
  for (const word of ['one ', 'two ', 'three ']) {
    type(ana, word);
    await pause(20);
  }
  ana.connect();
  await until(() => ana.saved, 'the edits are confirmed');
  assert.equal(await reload(), 'one two three ');
  assert.deepEqual(falselySaved, []);
});

test('deletions are confirmed and stored too', async (t) => {
  const { open, reload } = await setUp(t);
  const ana = open('Ana');
  type(ana, 'Fog rolls in');
  await until(() => ana.saved, 'the text is saved');
  ana.text('scene').delete(3, 6);
  assert.equal(ana.saved, false);
  await until(() => ana.saved, 'the deletion is saved');
  assert.equal(await reload(), 'Fog in');
});

test('clients recover when the database process is killed and started again', async (t) => {
  const { open, reload, falselySaved } = await setUp(t);
  const ana = open('Ana');
  type(ana, 'before ');
  await until(() => ana.saved, 'the first edit is saved');
  await database.kill();
  type(ana, 'during ');
  const ben = open('Ben'); // The draft may not even load yet.
  type(ben, 'also ');
  await pause(1500);
  assert.equal(ana.saved, false);
  assert.equal(ben.saved, false);
  await database.start();
  await until(() => ana.saved && ben.saved, 'both are saved', 30_000);
  await until(() => read(ana) === read(ben), 'both see the same text');
  assert.equal(await reload(), read(ana));
  assert.deepEqual(read(ana).trim().split(' ').sort(), ['also', 'before', 'during']);
  assert.deepEqual(falselySaved, []);
});

test('random typing, dropped connections, and failed saves lose and repeat nothing', async (t) => {
  const { store, open, reload, falselySaved } = await setUp(t);
  const clients = ['Ana', 'Ben', 'Cy'].map((name) => open(name, 5));
  const expected: string[] = [];
  let faults = 0;
  store.delay = 2;
  store.beforeSave = () => { if (Math.random() < 0.05) { faults++; throw new Error('Cannot save.'); } };
  store.afterCommit = () => { if (Math.random() < 0.03) { faults++; throw new Error('Saved, but the reply was lost.'); } };
  for (let step = 0; step < 600; step++) {
    const client = clients[step % clients.length]!;
    const word = `w${step}`;
    expected.push(word);
    client.text('scene').insert(0, `${word} `);
    if (Math.random() < 0.02) { faults++; client.dropConnection(); }
    await pause(Math.random() * 8);
  }
  store.beforeSave = store.afterCommit = undefined;
  await until(() => clients.every((client) => client.saved), 'everyone is saved', 30_000);
  const text = await reload();
  await until(() => clients.every((client) => read(client) === text), 'everyone sees the stored text');
  assert.deepEqual(text.trim().split(' ').sort(), expected.sort());
  assert.deepEqual(falselySaved, []);
  t.diagnostic(`${faults} faults, ${store.commits} saves for ${expected.length} edits`);
});

test("Hocuspocus's own signal says synced too early, which is why we have our own", async (t) => {
  const { draft, store, server } = await setUp(t);
  const document = new Y.Doc();
  const socket = new HocuspocusProviderWebsocket({ url: server.url, WebSocketPolyfill: WebSocket });
  let early = false;
  const provider = new HocuspocusProvider({
    websocketProvider: socket, name: draft, document, token: 'Ana',
    onUnsyncedChanges: ({ number }) => {
      if (number === 0 && store.committed.getText('scene').length < document.getText('scene').length) early = true;
    },
  });
  t.after(() => { provider.destroy(); socket.destroy(); });
  provider.attach();
  await until(() => provider.synced, 'it is connected');
  store.delay = 50;
  socket.disconnect();
  await pause(50);
  for (const word of ['one ', 'two ', 'three ']) document.getText('scene').insert(0, word);
  void socket.connect();
  await until(() => store.committed.getText('scene').length === document.getText('scene').length, 'all is stored');
  assert.equal(early, true);
});
