import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Snapshot } from '../../core/merge.ts';
import { DraftClient } from './client.ts';
import { Database, freePort } from './database.ts';
import type { Command, Reply } from './main.ts';
import { DraftStore } from './store.ts';
import { earnest, pause, replace, restructure, storedDocument, until, work, wordsOf } from './test-support.ts';
import { assertValidDraft } from './tree.ts';
import type { Node, Tree } from './tree.ts';

/** Stages 2 and 3: an agent's work lands, or is undone, completely or not at all, whenever the server is killed. */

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

type Json = any;
const start = await earnest();
const act = (start.tree as Json).script.acts[0];
const scene = act.scenes[0];
const lines: string = scene.text.$text;
const scenes = (tree: Tree) => (tree as Json).script.acts[0].scenes as Node[];
let drafts = 0;

async function setUp(t: TestContext) {
  const draft = `crash-${++drafts}`;
  const store = new DraftStore(database.url);
  await store.createTables();
  await store.createDraft(draft, start.tree, start.texts);
  const server = new ServerProcess(await freePort());
  /** Types words that are never repeated, and keeps its own record of which were confirmed. */
  const typed: string[] = [];
  const confirmed = new Set<string>();
  const ana = new DraftClient({
    url: server.url, draft, author: 'Ana', saveDelay: 3, onSaved: () => typed.forEach((word) => confirmed.add(word)),
  });
  let typing = true;
  const stopped = (async () => {
    while (typing) {
      typed.push(`ana${typed.length}`);
      ana.text(lines).insert(0, `${typed.at(-1)} `);
      await pause(Math.random() * 30);
    }
  })();
  const stop = async () => { typing = false; await stopped; };
  t.after(async () => {
    await stop();
    ana.destroy();
    await server.kill();
    await store.close();
    if (!(t as { passed?: boolean }).passed) t.diagnostic(`The server printed: ${server.output || 'nothing'}`);
  });
  /** Looks in the store itself while the server is down, because Ana would send it whatever it had lost. */
  const check = async () => {
    const wanted = [...confirmed]; // Taken first: a word confirmed before the crash must be there now.
    const [stored, document] = [await store.load(draft), await storedDocument(store, draft)];
    const read = (text: string) => document.getText(text).toString();
    assertValidDraft(stored.tree, read);
    const words = wordsOf(read(lines));
    assert.deepEqual(wanted.filter((word) => !words.includes(word)), [], 'Every confirmed word is stored.');
    assert.equal(new Set(words.filter((word) => word.startsWith('ana'))).size, words.filter((word) => word.startsWith('ana')).length);
    return { ...stored, read, confirmed: wanted.length };
  };
  const finish = async () => {
    await stop();
    await until(() => ana.saved, 'Ana is saved', 30_000);
    const state = await check();
    assert.deepEqual(wordsOf(state.read(lines)).filter((word) => word.startsWith('ana')).sort(), [...typed].sort());
    await until(() => ana.revision === state.revision && ana.annotationRevision === state.annotationRevision, 'Ana has the new tree');
    assert.equal(ana.text(lines).toString(), state.read(lines));
    return state;
  };
  return { draft, store, server, ana, typed, confirmed, check, finish };
}

/** Changes a word, moves the first scene, adds one, and deletes one. */
const agentWork = (now: Snapshot) => {
  const [first, second, third] = scenes(now.tree);
  const place = { parent: act.$id, field: 'scenes' };
  const moved = restructure(replace(now, lines, 'luxuriously', 'sparsely'), { op: 'move', node: first!.$id, to: { ...place, after: second!.$id } });
  return restructure(restructure(moved, { op: 'insert', to: { ...place, after: null }, texts: { title: 'The Garden' } }), { op: 'remove', node: third!.$id });
};

const steps = [
  'state:locked', 'land:locked', 'version:content', 'version:written', 'version:covered', 'land:text', 'land:tree', 'land:notes', 'land:recorded',
  'land:committed', 'land:applied', 'land:sent',
];
for (const step of steps) {
  test(`killed while landing, at ${step}`, async (t) => {
    const { draft, store, server, typed, confirmed, check, finish } = await setUp(t);
    await server.start();
    await until(() => confirmed.size > 5, 'some words are confirmed');
    const id = await work(store, draft, agentWork);
    const { revision } = await store.load(draft);
    // Otherwise the draft is still what the agent started from, and landing need not write a version before it.
    const next = typed.length;
    await until(() => confirmed.has(`ana${next}`), 'a new word is confirmed');
    server.send({ run: 'crash', at: step });
    server.send({ run: 'land', draft, id: 'once', work: id });
    await until(() => !server.running, 'the server has killed itself');

    const during = await check();
    const landed = ['land:committed', 'land:applied', 'land:sent'].includes(step);
    assert.equal(during.revision > revision, landed);
    assert.equal(/sparsely/.test(during.read(lines)), landed);
    assert.equal(scenes(during.tree)[0]!.$id === scene.$id, !landed);
    assert.equal(during.deleted.length, landed ? 1 : 0);
    // The version it started from, the agent's work, and the versions before and after landing.
    assert.equal((await store.versions(draft)).length, landed ? 4 : 2);

    await server.start();
    await server.run({ run: 'land', draft, id: 'once', work: id });
    const end = await finish();
    assert.equal(end.read(lines).match(/sparsely/g)?.length, 1);
    assert.equal(scenes(end.tree).length, scenes(start.tree).length);
    assert.equal((await store.versions(draft)).length, 4);
  });
}

for (const step of ['land:text', 'land:tree', 'land:recorded', 'land:committed', 'land:applied']) {
  test(`killed while undoing, at ${step}`, async (t) => {
    const { draft, store, server, confirmed, check, finish } = await setUp(t);
    await server.start();
    await until(() => confirmed.size > 5, 'some words are confirmed');
    const id = await work(store, draft, agentWork);
    await server.run({ run: 'land', draft, id: 'landing', work: id });
    const { revision } = await store.load(draft);
    server.send({ run: 'crash', at: step });
    server.send({ run: 'undo', draft, id: 'undo', landing: 'landing' });
    await until(() => !server.running, 'the server has killed itself');
    const during = await check();
    const undone = ['land:committed', 'land:applied'].includes(step);
    assert.equal(during.revision > revision, undone);
    assert.equal(/luxuriously/.test(during.read(lines)), undone);
    assert.deepEqual(during.deleted.map(({ author }) => author), undone ? ['Ana'] : ['Agent']);

    await server.start();
    await server.run({ run: 'undo', draft, id: 'undo', landing: 'landing' });
    const end = await finish();
    assert.equal(end.read(lines).match(/luxuriously/g)?.length, 1);
    assert.deepEqual(scenes(end.tree), scenes(start.tree));
  });
}

test('killed at random moments, over and over, while one agent after another lands', async (t) => {
  const { draft, store, server, typed, confirmed, check, finish } = await setUp(t);
  const rounds = Number(process.env.KILLS ?? 20);
  let [during, landings] = [0, 0];
  await server.start(draft);
  for (let round = 0; round < rounds; round++) {
    const before = confirmed.size;
    await until(() => {
      assert.ok(server.running, `The server stopped by itself.\n${server.output}`);
      return confirmed.size > before;
    }, 'more is confirmed');
    const id = await work(store, draft, (now) => restructure(now, {
      op: 'insert', to: { parent: act.$id, field: 'scenes', after: null }, texts: { title: `Garden ${round}` },
    }));
    const { revision } = await store.load(draft);
    server.send({ run: 'land', draft, id, work: id });
    await pause(Math.random() * 60);
    await server.kill();
    if ((await check()).revision > revision) landings++;
    else during++;
    await server.start(draft);
    await server.run({ run: 'land', draft, id, work: id });
  }
  const { tree, read } = await finish();
  const titles = scenes(tree).map(({ title }) => read((title as { $text: string }).$text)).filter((title) => title.startsWith('Garden'));
  assert.deepEqual(titles, Array.from({ length: rounds }, (_, round) => `Garden ${rounds - 1 - round}`), 'Each landed once, and in order.');
  t.diagnostic(`${rounds} kills: ${during} before the work was stored and ${landings} after; ${typed.length} words`);
});
