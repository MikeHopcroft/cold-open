import assert from 'node:assert/strict';
import { once } from 'node:events';
import { request as httpRequest } from 'node:http';
import { after, before, beforeEach, test } from 'node:test';
import type { TestContext } from 'node:test';
import WebSocket from 'ws';
import { LocalPostgres } from '../dev/postgres.ts';
import { newDraft, pause, scene, small, storedText } from '../tests/support/drafts.ts';
import { Browser, numbered, startProxy, until } from '../tests/support/live.ts';
import { startApp } from './app.ts';
import type { App } from './app.ts';
import { Database } from './database.ts';
import { listVersions, readVersion } from './versions.ts';

/** Live editing through the real server: what people are told is saved is stored, whatever goes wrong. */

let postgres: LocalPostgres;
let database: Database;
before(async () => {
  postgres = await LocalPostgres.create();
  database = new Database(postgres.url);
  await database.migrate();
});
after(async () => {
  await database.close();
  await postgres.remove();
});

/** What the server does after each step of its work, which the tests change to cause faults. */
let onStep: (step: string) => void | Promise<void>;
beforeEach(() => { onStep = () => undefined; });

const start = (t: TestContext, log?: (message: string) => void): Promise<App> => startApp({
  database: postgres.url, port: 0, pages: () => (_request, response) => { response.end('The page.'); },
  afterStep: (step) => onStep(step), ...(log ? { log } : {}),
}).then((app) => {
  t.after(() => app.stop());
  return app;
});

async function setUp(t: TestContext, words = '') {
  // Hocuspocus logs each failed save, and these tests cause many on purpose.
  t.mock.method(console, 'error', () => undefined);
  const ids = await newDraft(database, { ...small, texts: new Map([[scene, words]]) });
  const app = await start(t);
  await app.ready;
  const open = (name: string, saveDelay?: number, address = app.url) => {
    const browser = new Browser(database, address, ids.draft, name, saveDelay);
    t.after(() => browser.close());
    return browser;
  };
  return { ...ids, app, open, stored: () => storedText(database, ids.draft) };
}

test('an edit is confirmed, and shown to others, only after it is stored', async (t) => {
  const { open, stored, draft } = await setUp(t);
  const [ana, ben] = [open('Ana'), open('Ben')];
  await until(() => ana.connection.online && ben.connection.online, 'both are connected');
  let release = () => {};
  let waiting = false;
  onStep = (step) => (step !== 'save:received' ? undefined : new Promise<void>((resolve) => { waiting = true; release = resolve; }));
  ana.word();
  await until(() => waiting, 'the edit is about to be stored');
  await pause(100);
  assert.deepEqual([ana.saved, ben.text, typeof ana.connection.unsavedSince], [false, '', 'number']);
  onStep = () => undefined;
  release();
  await until(() => ana.saved && ben.text === 'a0 ', 'it is confirmed, and Ben sees it');
  assert.equal(ana.connection.unsavedSince, undefined);
  ben.word();
  await until(() => ben.saved, 'Ben is saved');
  ana.connection.text(scene).delete(0, 3);
  assert.equal(ana.saved, false);
  await until(() => ana.saved, 'a deletion is confirmed too');
  assert.equal(await stored(), 'a0 ');
  const { rows } = await database.pool.query<{ name: string }>(
    'select p.name from text_edit e join person p on p.id = e.author where draft = $1 order by e.id', [draft]);
  assert.deepEqual(rows.map(({ name }) => name), ['Ana', 'Ana', 'Ben', 'Ana'], 'the first stored the draft');
});

test('someone who joins gets the text, tree, and notes as they are', async (t) => {
  const { open, draft } = await setUp(t, 'Fog rolls in.');
  const ana = open('Ana');
  await until(() => ana.connection.online && ana.text !== '', 'Ana has the draft');
  assert.deepEqual([ana.text, ana.connection.tree, ana.connection.revision], ['Fog rolls in.', small.tree, 1]);
  assert.deepEqual(ana.connection.annotations, []);
  const none = new Browser(database, 'http://127.0.0.1:1', draft, 'Nobody');
  await pause(50);
  assert.equal(none.connection.online, false);
  await none.close();
});

test('a browser tries again when a draft cannot be opened', async (t) => {
  const { open } = await setUp(t, 'Fog.');
  let failures = 0;
  onStep = (step) => { if (step === 'draft:loading' && failures++ < 3) throw new Error('Cannot read.'); };
  const browsers = ['Ana', 'Zoë'].map((name) => open(name));
  await until(() => browsers.every(({ connection, text }) => connection.online && text === 'Fog.'), 'all have the draft');
  assert(failures > 3);
});

test('an edit is stored after saves that failed, and once if only the reply was lost', async (t) => {
  const { open, stored } = await setUp(t);
  const ana = open('Ana');
  await until(() => ana.connection.online, 'Ana is connected');
  let failures = 0;
  onStep = (step) => { if (step === 'save:received') { failures++; throw new Error('Cannot save.'); } };
  ana.word();
  await until(() => failures >= 3, 'it has been tried again');
  ana.word();
  await pause(100);
  assert.equal(ana.saved, false);
  onStep = () => undefined;
  await until(() => ana.saved, 'both are stored');

  onStep = (step) => { if (step === 'save:committed') { onStep = () => undefined; throw new Error('The reply was lost.'); } };
  ana.word();
  await until(() => ana.saved, 'the third is stored');
  onStep = (step) => { if (step === 'save:committed') { onStep = () => undefined; ana.drop(); } };
  ana.word();
  await until(() => ana.saved, 'the fourth is stored');
  assert.equal(await stored(), 'a3 a2 a1 a0 ');
  assert.equal(ana.text, await stored());
});

test('edits made without a connection are not confirmed until all of them are stored', async (t) => {
  const { draft, app, stored } = await setUp(t);
  const proxy = await startProxy();
  t.after(() => proxy.close());
  proxy.to(app.url);
  const ana = new Browser(database, proxy.url, draft, 'Ana', 5);
  t.after(() => ana.close());
  await until(() => ana.connection.online, 'Ana is connected');
  proxy.to(undefined);
  ana.drop();
  await until(() => !ana.connection.online, 'the connection is gone');
  for (let word = 0; word < 3; word++) { ana.word(); await pause(20); }
  onStep = (step) => (step === 'save:received' ? pause(50) : undefined);
  proxy.to(app.url);
  await until(() => ana.saved, 'the edits are confirmed');
  assert.equal(await stored(), 'a2 a1 a0 ');
});

test('random typing, dropped connections, and failed saves lose and repeat nothing', async (t) => {
  const { open, stored } = await setUp(t);
  const browsers = ['Ana', 'Ben', 'Cy'].map((name) => open(name, 5));
  let faults = 0;
  onStep = async (step) => {
    if (step === 'save:received') await pause(2);
    if (step === 'save:received' && Math.random() < 0.05) { faults++; throw new Error('Cannot save.'); }
    if (step === 'save:committed' && Math.random() < 0.03) { faults++; throw new Error('The reply was lost.'); }
  };
  for (let step = 0; step < 450; step++) {
    const browser = browsers[step % 3]!;
    browser.word();
    if (Math.random() < 0.02) { faults++; browser.drop(); }
    await pause(Math.random() * 6);
  }
  onStep = () => undefined;
  await until(() => browsers.every(({ saved }) => saved), 'everyone is saved', 30_000);
  const text = await stored();
  await until(() => browsers.every((browser) => browser.text === text), 'everyone sees what is stored');
  assert.deepEqual(numbered(text).sort(), browsers.flatMap(({ typed }) => typed).sort());
  assert(faults > 10);
  t.diagnostic(`${faults} faults`);
});

test('a version is saved before someone deletes a lot', async (t) => {
  const words = 'Something that could never be written again. '.repeat(10);
  const { draft, open } = await setUp(t, words);
  const ana = open('Ana');
  await until(() => ana.text === words, 'Ana has the text');
  ana.insert('And this. ');
  await until(() => ana.saved, 'it is stored');
  ana.connection.text(scene).delete(0, ana.text.length);
  await until(() => ana.saved, 'the deletion is stored');
  const [, version] = await listVersions(database, draft);
  assert.equal(version!.reason, 'deleting');
  assert.equal((await readVersion(database.pool, draft, version!.id)).texts.get(scene), `And this. ${words}`);
});

const restore = (app: App, draft: string, version: unknown, person = 'Ana') =>
  fetch(`${app.url}/api/drafts/${draft}/restore?person=${person}`, { method: 'POST', body: JSON.stringify({ version }) });

test('restoring a version reaches everyone, and loses nothing that is typed meanwhile', async (t) => {
  const { draft, app, open, stored } = await setUp(t);
  const [ana, ben] = [open('Ana'), open('Ben')];
  ana.insert('one two three ');
  await until(() => ana.saved && ben.text === ana.text, 'both have the text');
  ana.connection.text(scene).delete(0, 4);
  await until(() => ana.saved, 'the change is stored');
  const [first] = await listVersions(database, draft);
  const stop = ben.keepTyping(3);
  await pause(50);
  const response = await restore(app, draft, first!.id);
  assert.equal(response.status, 200, await response.text());
  await pause(50);
  await stop();
  await until(() => ana.saved && ben.saved, 'everything is stored');
  const text = await stored();
  await until(() => ana.text === text && ben.text === text, 'both see what is stored');
  assert(!/one|two|three/.test(text), text);
  await until(() => ana.connection.revision === 2 && ben.connection.revision === 2, 'both have the new tree');
  // Each of Ben's words is either live, or in the version made just before.
  const replaced = (await listVersions(database, draft)).find(({ reason }) => reason === 'restoring')!;
  const kept = new Set(numbered(text + (await readVersion(database.pool, draft, replaced.id)).texts.get(scene)!));
  assert.deepEqual(ben.typed.filter((word) => !kept.has(word)), []);
});

test('a restore that was stored but reported as failed still reaches everyone', async (t) => {
  const { draft, app, open, stored } = await setUp(t, 'one ');
  const ana = open('Ana');
  await until(() => ana.text === 'one ', 'Ana has the text');
  ana.insert('two ');
  await until(() => ana.saved, 'the change is stored');
  onStep = (step) => { if (step === 'restore:committed') throw new Error('The reply was lost.'); };
  const [first] = await listVersions(database, draft);
  assert.equal((await restore(app, draft, first!.id)).status, 500);
  assert.equal(await stored(), 'one ');
  await until(() => ana.text === 'one ' && ana.connection.revision === 2, 'Ana sees what is stored');

  // The same, when the draft cannot be read again at first.
  ana.insert('three ');
  await until(() => ana.saved, 'the next change is stored');
  let failures = 0;
  onStep = (step) => {
    if (step === 'restore:committed') throw new Error('The reply was lost.');
    if (step === 'draft:loading' && failures++ < 3) throw new Error('Cannot read.');
  };
  assert.equal((await restore(app, draft, first!.id)).status, 500);
  await until(() => ana.text === 'one ' && ana.connection.revision === 3, 'Ana sees what is stored');
});

test('people go on typing when the database is killed and started again', async (t) => {
  const { open, stored } = await setUp(t);
  const ana = open('Ana');
  ana.word();
  await until(() => ana.saved, 'the first edit is stored');
  await postgres.kill();
  ana.word();
  const ben = open('Ben'); // The server cannot even open the draft.
  ben.word();
  await pause(1500);
  assert.deepEqual([ana.saved, ben.saved], [false, false]);
  await postgres.start();
  await until(() => ana.saved && ben.saved && ana.text === ben.text, 'both are stored, and see the same', 30_000);
  assert.deepEqual(numbered(await stored()).sort(), ['a0', 'a1', 'b0']);
});

test('a new server waits for the old one, and people go on typing', async (t) => {
  const { draft, app, stored } = await setUp(t);
  const proxy = await startProxy();
  t.after(() => proxy.close());
  proxy.to(app.url);
  const browsers = ['Ana', 'Ben'].map((name) => new Browser(database, proxy.url, draft, name));
  t.after(() => Promise.all(browsers.map((browser) => browser.close())));
  const stop = browsers.map((browser) => browser.keepTyping(10));
  await until(() => browsers.every(({ typed }) => typed.length > 20), 'both are typing');

  const messages: string[] = [];
  const next = await start(t, (message) => messages.push(message));
  const health = async () => (await fetch(`${next.url}/api/health`)).json();
  await pause(600);
  assert.deepEqual(await health(), { ready: false });
  assert.match(messages.join(), /another server/);
  assert.equal(await (await fetch(next.url)).text(), 'The page.', 'it answers, so a platform knows that it may stop the old one');
  assert.equal((await fetch(`${next.url}/api/projects`)).status, 503);
  // The platform already sends new connections there, and the old one still has its own.
  proxy.to(next.url);
  browsers[0]!.drop();
  await pause(200);
  assert.equal(browsers[0]!.connection.online, false);

  const stopping = Date.now();
  await app.stop();
  await next.ready;
  const gap = Date.now() - stopping;
  await until(() => browsers.every(({ connection }) => connection.online), 'both are connected to the new one');
  const typed = browsers.map((browser) => browser.typed.length);
  await until(() => browsers.every((browser, index) => browser.typed.length > typed[index]! + 20), 'both are still typing');
  await Promise.all(stop.map((each) => each()));
  await until(() => browsers.every(({ saved }) => saved), 'everything is stored');
  assert.deepEqual(numbered(await stored()).sort(), browsers.flatMap((browser) => browser.typed).sort());
  assert(gap < 2000, `${gap} ms`);
  t.diagnostic(`the new server was ready ${gap} ms after the old one was told to stop`);
});

test('a server that loses its lock closes every draft until it has the lock again', async (t) => {
  const { app, open, stored } = await setUp(t);
  const ana = open('Ana');
  ana.word();
  await until(() => ana.saved, 'the first edit is stored');
  const take = () => database.pool.query<{ stopped: boolean }>(`select pg_terminate_backend(pid) as stopped from pg_locks where locktype = 'advisory' and granted`);
  // Another server gets the lock in the same moment.
  const other = await start(t);
  assert.equal((await take()).rows.length, 1);
  const health = async (each: App) => ((await (await fetch(`${each.url}/api/health`)).json()) as { ready: boolean }).ready;
  await until(async () => !(await health(app)) || await health(other), 'it has noticed');
  await until(async () => (await health(app)) !== (await health(other)), 'exactly one of them is ready');
  if (await health(other)) {
    ana.word();
    await pause(300);
    assert.equal(ana.connection.online, false);
    await other.stop();
  }
  ana.word();
  await until(() => ana.saved, 'Ana is connected again');
  assert.deepEqual(numbered(await stored()).sort(), [...ana.typed].sort());
});

test('only our own page may connect or ask, and only as someone', async (t) => {
  const { draft, app } = await setUp(t);
  const { port } = new URL(app.url);
  const status = (path: string, headers: Record<string, string>, method = 'GET') => new Promise<number>((resolve, reject) => {
    httpRequest({ port, host: '127.0.0.1', path, headers, method }, (response) => { response.resume(); resolve(response.statusCode!); }).on('error', reject).end();
  });
  const own = { host: `localhost:${port}` };
  assert.equal(await status('/api/projects', own), 200);
  assert.equal(await status('/api/projects', { ...own, origin: `http://localhost:${port}` }), 200);
  for (const headers of [{ ...own, origin: 'http://evil.example' }, { ...own, origin: 'null' }, { host: 'evil.example' }, { host: `localhost.evil.example:${port}` }]) {
    assert.equal(await status('/api/projects', headers), 403, JSON.stringify(headers));
  }
  const connect = async (path: string, headers = {}) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${path}`, { headers });
    const result = await Promise.race([
      once(socket, 'open').then(() => 101),
      new Promise<number>((resolve) => { socket.on('unexpected-response', (_, { statusCode }) => resolve(statusCode!)); socket.on('error', () => resolve(0)); }),
    ]);
    socket.terminate();
    return result;
  };
  assert.equal(await connect('/live?person=Ana'), 101);
  assert.equal(await connect('/live?person=Ana', { origin: 'http://evil.example' }), 403);
  assert.equal(await connect('/live'), 401);
  assert.equal(await connect(`/live?person=${'x'.repeat(81)}`), 401);
  assert.equal(await connect('/elsewhere'), 0);

  const [version] = await listVersions(database, draft);
  const unknown = '00000000-0000-4000-8000-000000000000';
  const versions = await (await fetch(`${app.url}/api/drafts/${draft}/versions`)).json() as { id: string }[];
  assert.deepEqual(versions.map(({ id }) => id), [version!.id]);
  assert.equal((await restore(app, draft, unknown)).status, 404);
  assert.equal((await restore(app, unknown, version!.id)).status, 404);
  assert.equal((await restore(app, draft, 'latest')).status, 400);
  assert.equal((await restore(app, draft, version!.id, '')).status, 401);
  assert.equal((await fetch(`${app.url}/api/drafts/${draft}/restore?person=Ana`, { method: 'POST', body: 'not JSON' })).status, 400);
  assert.equal((await fetch(`${app.url}/api/nothing`)).status, 404);
});

test('messages that no browser of ours would send change nothing', async (t) => {
  const { app, open, stored } = await setUp(t, 'kept ');
  const ana = open('Ana');
  await until(() => ana.connection.online && ana.text === 'kept ', 'Ana has the draft');
  const { provider } = ana.connection;
  for (const text of ['', 'null', '7', '{}', '{"type":"tree","revision":99,"tree":{}}', '{"type":"checkpoint","edit":"9"}', '{"type":"hello"}', '{"type":"stored","edit":1}']) {
    provider.sendStateless(text);
  }
  ana.word();
  await until(() => ana.saved, 'the server still works');
  assert.equal(await stored(), 'a0 kept ');
  const ben = open('Ben');
  await until(() => ben.text === 'a0 kept ', 'and for others');
  assert.deepEqual(ben.connection.tree, small.tree);
  assert.equal(((await (await fetch(`${app.url}/api/health`)).json()) as { ready: boolean }).ready, true);
});
