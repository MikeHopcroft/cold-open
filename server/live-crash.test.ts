import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LocalPostgres } from '../dev/postgres.ts';
import { newDraft, pause, scene, storedText } from '../tests/support/drafts.ts';
import { Browser, numbered, startProxy, until } from '../tests/support/live.ts';
import { Database } from './database.ts';
import { loadDraft } from './drafts.ts';
import { listVersions, readVersion } from './versions.ts';

/** Killing the whole server while people type. crash.test.ts does the same to the storage code alone, at more places. */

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

const program = fileURLToPath(new URL('../tests/support/app-process.ts', import.meta.url));

async function setUp(t: TestContext) {
  const { draft } = await newDraft(database);
  const proxy = await startProxy();
  let child: ChildProcess | undefined;
  const running = () => child?.exitCode === null && child.signalCode === null;
  const server = {
    running,
    async start(): Promise<void> {
      // What Hocuspocus logs about connections that end is only noise here.
      child = fork(program, { env: { ...process.env, DATABASE_URL: postgres.url }, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      const [url] = await once(child, 'message', { signal: AbortSignal.timeout(20_000) }) as [string];
      proxy.to(url);
    },
    crashAt: (step: string) => child!.send(step),
    async kill(): Promise<void> {
      if (!running()) return;
      const exit = once(child!, 'exit');
      child!.kill('SIGKILL');
      await exit;
    },
  };
  await server.start();
  const browsers = ['Ana', 'Ben', 'Cy'].map((name) => new Browser(database, proxy.url, draft, name));
  await until(() => browsers.every(({ connection }) => connection.online), 'everyone is connected');
  const typing = browsers.map((browser) => browser.keepTyping(15));
  t.after(async () => {
    await Promise.all(typing.map((stop) => stop()));
    const closed = await Promise.allSettled(browsers.map((browser) => browser.close()));
    // Whatever went wrong. Otherwise it would keep the lock, and the next test would wait for it.
    await server.kill();
    proxy.close();
    for (const result of closed) if (result.status === 'rejected') throw result.reason;
  });
  const finish = async () => {
    await Promise.all(typing.map((stop) => stop()));
    await until(() => browsers.every(({ saved }) => saved), 'everything is stored', 30_000);
    const text = await storedText(database, draft);
    await until(() => browsers.every((browser) => browser.text === text), 'everyone sees what is stored');
    return { stored: numbered(text), typed: browsers.flatMap((browser) => browser.typed) };
  };
  const more = async () => {
    const before = browsers.map(({ typed }) => typed.length);
    await until(() => browsers.every((browser, index) => browser.typed.length > before[index]! + 5 && browser.connection.online), 'everyone goes on typing');
  };
  return { draft, url: proxy.url, server, browsers, finish, more };
}

for (const step of ['save:received', 'save:committed', 'confirm:ready', 'confirm:sent']) {
  test(`the server is killed at ${step}`, async (t) => {
    const { server, finish, more } = await setUp(t);
    await more();
    server.crashAt(step);
    await until(() => !server.running(), 'the server has killed itself');
    await pause(100);
    await server.start();
    await more();
    const { stored, typed } = await finish();
    assert.deepEqual(stored.sort(), typed.sort());
  });
}

for (const step of ['restore:tree', 'restore:committed', 'restore:applied']) {
  test(`the server is killed while restoring a version, at ${step}`, async (t) => {
    const { draft, url, server, browsers, finish, more } = await setUp(t);
    await more();
    server.crashAt(step);
    const [first] = await listVersions(database, draft);
    await assert.rejects(fetch(`${url}/api/drafts/${draft}/restore?person=Ana`, { method: 'POST', body: JSON.stringify({ version: first!.id }) }));
    const restored = (await loadDraft(database, draft)).revision > 1;
    assert.equal(restored, step !== 'restore:tree');
    await server.start();
    await more();
    const { stored, typed } = await finish();
    const history = await Promise.all((await listVersions(database, draft)).map(({ id }) => readVersion(database.pool, draft, id)));
    const kept = new Set([...stored, ...history.flatMap(({ texts }) => numbered(texts.get(scene)!))]);
    assert.deepEqual(typed.filter((word) => !kept.has(word)), []);
    if (!restored) assert.equal(stored.length, typed.length);
    await until(() => browsers.every(({ connection }) => connection.revision === (restored ? 2 : 1)), 'everyone has the tree');
  });
}

const kills = Number(process.env.KILLS ?? 10);
test('the server is killed at random moments, over and over', { timeout: 30_000 + kills * 5000 }, async (t) => {
  const { server, finish, more } = await setUp(t);
  for (let kill = 0; kill < kills; kill++) {
    await more();
    await pause(Math.random() * 100);
    await server.kill();
    await pause(Math.random() * 100);
    await server.start();
  }
  const { stored, typed } = await finish();
  assert.deepEqual(stored.sort(), typed.sort());
  t.diagnostic(`${kills} kills, ${typed.length} words`);
});
