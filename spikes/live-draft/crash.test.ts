import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DraftClient } from './client.ts';
import { Database, freePort } from './database.ts';
import type { Command, Reply } from './main.ts';
import { DraftStore } from './store.ts';
import { earnest, pause, read, scene, sceneTree, storedText, until, wordsOf } from './test-support.ts';
import { indexTree } from './tree.ts';
import type { Node } from './tree.ts';

/** Stage 2: no confirmed edit is lost, whenever the server is killed. */

let database: Database;
before(async () => { database = await Database.create(); });
after(async () => { await database.remove(); });

const program = fileURLToPath(new URL('main.ts', import.meta.url));

/** The server in its own process, which the tests kill and start again on the same port. */
class ServerProcess {
  readonly url: string;
  readonly #port: number;
  #child: ChildProcess | undefined;
  /** What the latest process printed, for the message of a failed test. */
  output = '';

  constructor(port: number) {
    this.#port = port;
    this.url = `ws://127.0.0.1:${port}`;
  }

  async start(housekeeping = ''): Promise<void> {
    const child = spawn(process.execPath, [program], {
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: { ...process.env, DATABASE_URL: database.url, PORT: String(this.#port), HOUSEKEEPING: housekeeping },
    });
    this.#child = child;
    this.output = '';
    for (const stream of [child.stdout, child.stderr]) stream!.on('data', (text: Buffer) => { this.output = (this.output + text).slice(-4000); });
    const [reply] = await Promise.race([
      once(child, 'message') as Promise<[Reply]>,
      once(child, 'close').then(([code, signal]) => assert.fail(`The server did not start (${code ?? signal}).\n${this.output}`)),
    ]);
    assert.ok('ready' in reply);
  }

  send(command: Command): void {
    this.#child!.send(command, () => undefined);
  }

  async run(command: Command): Promise<void> {
    const reply = once(this.#child!, 'message') as Promise<[Reply]>;
    this.send(command);
    assert.deepEqual((await reply)[0], { done: true }, `${command.run} failed.\n${this.output}`);
  }

  get running(): boolean {
    return this.#child?.exitCode === null && this.#child.signalCode === null;
  }

  async kill(): Promise<void> {
    if (!this.running) return;
    const exit = once(this.#child!, 'exit');
    this.#child!.kill('SIGKILL');
    await exit;
  }
}

/** Types words that are never repeated, and keeps its own record of which were confirmed. */
class Author {
  readonly client: DraftClient;
  readonly typed: string[] = [];
  readonly confirmed = new Set<string>();
  #typing: Promise<void> | undefined;
  #stop = false;

  constructor(url: string, draft: string, name: string, longestPause: number) {
    const client = this.client = new DraftClient({
      url, draft, author: name, saveDelay: 3,
      onSaved: () => this.typed.forEach((word) => this.confirmed.add(word)),
    });
    this.#typing = (async () => {
      for (let step = 0; !this.#stop; step++) {
        const word = `${name}${step}`;
        this.typed.push(word);
        client.text(scene).insert(0, `${word} `);
        await pause(Math.random() * longestPause);
      }
    })();
  }

  async stop(): Promise<void> {
    this.#stop = true;
    await this.#typing;
  }
}

let drafts = 0;

async function setUp(t: TestContext) {
  const draft = `crash-${++drafts}`;
  const store = new DraftStore(database.url);
  await store.createTables();
  await store.createDraft(draft, sceneTree);
  const server = new ServerProcess(await freePort());
  const authors: Author[] = [];
  t.after(async () => {
    for (const author of authors) { await author.stop(); author.client.destroy(); }
    await server.kill();
    await store.close();
    if (!(t as { passed?: boolean }).passed) t.diagnostic(`The server printed: ${server.output || 'nothing'}`);
  });
  const write = (name: string, longestPause = 8) => {
    const author = new Author(server.url, draft, name, longestPause);
    authors.push(author);
    return author;
  };
  /**
   * Looks in the store itself while the server is down. Asking a restarted server
   * would prove little, because clients send it whatever it lost.
   */
  const check = async (allowInHistory = false) => {
    // Taken first: a word confirmed before the crash must be there now.
    const confirmed = authors.flatMap((author) => [...author.confirmed]);
    const live = wordsOf(await storedText(store, draft));
    assert.equal(new Set(live).size, live.length, 'No word appears twice.');
    const versions = await Promise.all((await store.versions(draft)).map((id) => store.loadVersion(id)));
    const kept = new Set(live);
    if (allowInHistory) for (const version of versions) wordsOf(version.texts.get(scene)!).forEach((word) => kept.add(word));
    assert.deepEqual(confirmed.filter((word) => !kept.has(word)), [], 'Every confirmed word is stored.');
    return { confirmed: confirmed.length, versions: versions.length };
  };
  /** Everyone stops typing, and all of it ends up stored and visible to a newcomer. */
  const finish = async () => {
    for (const author of authors) await author.stop();
    await until(() => authors.every((author) => author.client.saved), 'everyone is saved', 30_000);
    const text = await storedText(store, draft);
    const newcomer = new DraftClient({ url: server.url, draft, author: 'Newcomer' });
    t.after(() => newcomer.destroy());
    await until(() => [...authors.map((author) => author.client), newcomer].every((client) => read(client) === text), 'everyone sees the stored text');
    return wordsOf(text).sort();
  };
  const open = (author: string, name: string) => {
    const client = new DraftClient({ url: server.url, draft: name, author });
    t.after(() => client.destroy());
    return client;
  };
  return { draft, store, server, write, open, check, finish };
}

const saveSteps = ['save:received', 'save:committed', 'confirm:ready', 'confirm:sent'];
const versionSteps = ['state:locked', 'version:content', 'version:written', 'version:covered', 'version:committed'];
const foldSteps = ['fold:locked', 'fold:snapshot', 'fold:deleted', 'fold:committed'];
const restoreSteps = [
  'state:locked', 'version:written', 'version:covered', 'restore:edited', 'restore:tree', 'restore:committed', 'restore:applied',
];

const changeSteps = [
  'change:locked', 'change:text', 'change:tree', 'change:logged', 'change:committed', 'change:applied', 'change:sent',
];

for (const [operation, steps] of [['save', saveSteps], ['version', versionSteps], ['fold', foldSteps]] as const) {
  for (const step of steps) {
    test(`killed while running ${operation}, at ${step}`, async (t) => {
      const { draft, server, write, check, finish } = await setUp(t);
      await server.start();
      const authors = [write('a'), write('b')];
      await until(() => authors.every((author) => author.confirmed.size > 10), 'some words are confirmed');
      await server.run({ run: 'version', draft });
      if (operation !== 'save') await pause(50);
      server.send({ run: 'crash', at: step });
      if (operation !== 'save') server.send({ run: operation, draft });
      await until(() => !server.running, 'the server has killed itself');
      const { confirmed } = await check();
      assert.ok(confirmed > 20);
      await server.start();
      await pause(100);
      await server.run({ run: 'version', draft });
      await server.run({ run: 'fold', draft });
      assert.deepEqual(await finish(), authors.flatMap((author) => author.typed).sort());
    });
  }
}

for (const step of restoreSteps) {
  test(`killed while restoring a version, at ${step}`, async (t) => {
    const { draft, store, server, write, check, finish } = await setUp(t);
    await server.start();
    const author = write('a');
    await until(() => author.confirmed.size > 10, 'some words are confirmed');
    await server.run({ run: 'version', draft });
    const [version] = await store.versions(draft);
    await pause(100);
    const revision = (await store.load(draft)).revision;
    server.send({ run: 'crash', at: step });
    server.send({ run: 'restore', draft, version: version! });
    await until(() => !server.running, 'the server has killed itself');
    await check(true);

    // It happened completely or not at all: the tree, the text, and the version made first.
    const restored = (await store.load(draft)).revision > revision;
    assert.equal(restored, ['restore:committed', 'restore:applied'].includes(step));
    assert.equal((await store.versions(draft)).length, restored ? 2 : 1);
    await server.start();
    const live = new Set(await finish());
    const history = await Promise.all((await store.versions(draft)).map((id) => store.loadVersion(id)));
    const old = new Set(history.flatMap(({ texts }) => wordsOf(texts.get(scene)!)));
    assert.deepEqual(author.typed.filter((word) => !live.has(word) && !old.has(word)), []);
    if (!restored) assert.equal(live.size, author.typed.length);
  });
}

for (const step of changeSteps) {
  test(`killed while changing the tree, at ${step}`, async (t) => {
    const { draft, store, server, open } = await setUp(t);
    const { tree, texts } = await earnest();
    const project = `${draft}-earnest`;
    await store.createDraft(project, tree, texts);
    await server.start();
    const client = open('Ana', project);
    await until(() => client.online, 'Ana has the draft');
    const act = (((client.tree!.script as Node).acts as Node[])[0]!);
    const scenes = (act.scenes as Node[]).length;
    server.send({ run: 'crash', at: step });
    const answer = client.change({ op: 'insert', to: { parent: act.$id, field: 'scenes', after: null }, texts: { title: 'The Garden' } });
    await until(() => !server.running, 'the server has killed itself');

    // Either all of it is stored or none of it.
    const during = await store.load(project);
    assert.equal(during.revision, ['change:committed', 'change:applied', 'change:sent'].includes(step) ? 2 : 1);
    await server.start();
    const outcome = await answer;
    assert.ok(outcome.done);
    // Ana did nothing more, and her scene was added exactly once.
    const after = await store.load(project);
    assert.equal(after.revision, 2);
    assert.equal((((after.tree.script as Node).acts as Node[])[0]!.scenes as Node[]).length, scenes + 1);
    await until(() => client.revision === 2, 'Ana has the new tree');
    const { $text } = indexTree(client.tree!).get(outcome.node)!.node.title as { $text: string };
    await until(() => client.text($text).toString() === 'The Garden', 'Ana has the title');
  });
}

test('killed at random moments, over and over, while people type', async (t) => {
  const { draft, store, server, write, check, finish } = await setUp(t);
  const rounds = Number(process.env.ROUNDS ?? 25);
  await server.start(draft);
  // Slower than in the other tests. Otherwise a long run ends up with more edits than the
  // server can store while it makes versions of an ever longer text.
  const authors = [write('a', 40), write('b', 40), write('c', 40)];
  let last = { confirmed: 0, versions: 0 };
  for (let round = 0; round < rounds; round++) {
    const before = last.confirmed;
    await until(() => {
      assert.ok(server.running, `The server stopped by itself.\n${server.output}`);
      return authors.reduce((sum, author) => sum + author.confirmed.size, 0) > before;
    }, 'more is confirmed');
    await pause(Math.random() * 200);
    await server.kill();
    last = await check();
    await server.start(draft);
  }
  const words = await finish();
  assert.deepEqual(words, authors.flatMap((author) => author.typed).sort());
  t.diagnostic(`${rounds} kills, ${words.length} words, ${last.versions} versions, ${(await store.edits(draft)).length} edits not folded`);
});
