import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import * as Y from 'yjs';
import { edit, newDraft, pause, rebuiltDocument, scene, storedDocument, storedText } from '../tests/support/drafts.ts';
import { TestPostgres } from '../tests/support/postgres.ts';
import type { Command, Reply } from '../tests/support/storage-process.ts';
import { Database } from './database.ts';
import { loadDraft } from './drafts.ts';
import { listVersions, readVersion } from './versions.ts';

/** No edit that was confirmed is lost, whenever the server or the database is killed. */

let postgres: TestPostgres;
let database: Database;
before(async () => {
  postgres = await TestPostgres.create();
  database = new Database(postgres.url);
  await database.migrate();
});
after(async () => {
  await database.close();
  await postgres.remove();
});

/** Wherever they are. A restore can take away the space between two of them. */
const wordsOf = (text: string): string[] => text.match(/[ab]\d+/g) ?? [];

const program = fileURLToPath(new URL('../tests/support/storage-process.ts', import.meta.url));

async function until(condition: () => boolean, what: string, timeout = 15_000): Promise<void> {
  for (const deadline = Date.now() + timeout; !condition(); await pause(5)) {
    if (Date.now() > deadline) assert.fail(`Timed out waiting until ${what}.`);
  }
}

/** The storage code in its own process, and the authors who send it what they type. */
class Server {
  readonly authors: Author[] = [];
  readonly failures: string[] = [];
  #child: ChildProcess | undefined;
  /** What `run` is waiting for. */
  #answer: { readonly to: Command['run']; readonly settle: (problem?: string) => void } | undefined;

  async start(): Promise<void> {
    const child = this.#child = fork(program, { serialization: 'advanced', env: { ...process.env, DATABASE_URL: postgres.url } });
    child.on('message', (reply: Reply) => {
      if ('stored' in reply) this.authors.find(({ id }) => id === reply.author)!.confirm(reply.stored);
      if ('failed' in reply) this.failures.push(`${reply.failed}: ${reply.message}`);
      if ('failed' in reply && reply.failed === this.#answer?.to) this.#answer.settle(reply.message);
      if ('done' in reply && reply.done === this.#answer?.to) this.#answer.settle();
    });
    child.on('exit', () => this.#answer?.settle('The server stopped.'));
    await once(child, 'message');
    this.authors.forEach((author) => author.resend());
  }

  send(command: Command): void {
    if (this.running) this.#child!.send(command, () => undefined);
  }

  async run(command: Command): Promise<void> {
    const problem = await new Promise<string | undefined>((settle) => {
      this.#answer = { to: command.run, settle };
      this.send(command);
    });
    this.#answer = undefined;
    assert.equal(problem, undefined, `${command.run} failed.`);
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

/** Types words that are never repeated, and sends each edit again until it is confirmed, as a browser does. */
class Author {
  readonly id: string;
  readonly typed: string[] = [];
  readonly confirmed = new Set<string>();
  readonly #waiting = new Map<number, Uint8Array>();
  readonly #server: Server;
  readonly #draft: string;
  readonly #typing: Promise<void>;
  #stop = false;

  constructor(server: Server, draft: string, id: string, name: string, document: Y.Doc, longestPause: number) {
    this.id = id;
    this.#server = server;
    this.#draft = draft;
    server.authors.push(this);
    this.#typing = (async () => {
      for (let step = 0; !this.#stop; step++) {
        const word = `${name}${step}`;
        this.typed.push(word);
        this.#waiting.set(step, edit(document, () => document.getText(scene).insert(0, `${word} `)));
        this.#send(step);
        await pause(Math.random() * longestPause);
      }
    })();
  }

  #send(step: number): void {
    this.#server.send({ run: 'save', draft: this.#draft, author: this.id, edit: step, data: this.#waiting.get(step)! });
  }

  /** A word is safe only when everything before it is stored too, because it may depend on that. */
  confirm(step: number): void {
    this.#waiting.delete(step);
    const [first = this.typed.length] = this.#waiting.keys();
    for (let safe = this.confirmed.size; safe < first; safe++) this.confirmed.add(this.typed[safe]!);
  }

  resend(): void {
    for (const step of this.#waiting.keys()) this.#send(step);
  }

  get saved(): boolean {
    return this.#waiting.size === 0;
  }

  async stop(): Promise<void> {
    this.#stop = true;
    await this.#typing;
  }
}

async function setUp(t: TestContext, longestPause = 6) {
  const { draft, ana, ben } = await newDraft(database);
  const server = new Server();
  await server.start();
  t.after(async () => {
    for (const author of server.authors) await author.stop();
    await server.kill();
  });
  for (const [id, name] of [[ana, 'a'], [ben, 'b']] as const) new Author(server, draft, id, name, await storedDocument(database, draft), longestPause);
  const confirmed = () => server.authors.flatMap((author) => [...author.confirmed]);
  const words = async (id: string) => wordsOf((await readVersion(database.pool, draft, id)).texts.get(scene)!);

  /** Looks in the database itself, because authors send a restarted server whatever it lost. */
  const check = async () => {
    const wanted = confirmed(); // Taken first: a word confirmed before the crash must be there now.
    const [live, rebuilt] = [await storedText(database, draft), (await rebuiltDocument(database, draft)).getText(scene).toString()];
    assert.equal(live, rebuilt, 'The edits alone give the same text as the snapshot.');
    const stored = wordsOf(live);
    assert.equal(new Set(stored).size, stored.length, 'No word appears twice.');
    const versions = await listVersions(database, draft);
    const history = await Promise.all(versions.map(({ id }) => words(id)));
    // Every version is complete. After a restore, older words may be only in history.
    const kept = new Set([...stored, ...history.flat()]);
    assert.deepEqual(wanted.filter((word) => !kept.has(word)), [], 'Every confirmed word is stored.');
    versions.forEach(({ parents }, index) => assert.deepEqual(parents, index ? [versions[index - 1]!.id] : []));
    return { stored, versions };
  };
  /** Everyone stops typing, and everything they typed ends up stored. */
  const finish = async () => {
    for (const author of server.authors) await author.stop();
    await until(() => server.authors.every((author) => author.saved), 'everything is stored', 30_000);
    await server.kill();
    const { stored } = await check();
    return { stored: new Set(stored), typed: server.authors.flatMap(({ typed }) => typed) };
  };
  return { draft, ana, server, confirmed, check, finish };
}

const steps = {
  save: ['save:received', 'save:committed'],
  version: ['draft:locked', 'version:content', 'version:written', 'version:included', 'version:committed'],
  fold: ['fold:locked', 'fold:snapshot', 'fold:marked', 'fold:committed'],
  restore: ['draft:locked', 'version:written', 'version:included', 'restore:edited', 'restore:tree', 'restore:committed'],
} as const;

for (const operation of ['save', 'version', 'fold'] as const) {
  for (const step of steps[operation]) {
    test(`killed while running ${operation}, at ${step}`, async (t) => {
      const { draft, server, confirmed, check, finish } = await setUp(t);
      await until(() => confirmed().length > 20, 'some words are confirmed');
      await server.run({ run: 'version', draft });
      const before = (await listVersions(database, draft)).length;
      await pause(30);
      server.send({ run: 'crash', at: step });
      if (operation !== 'save') server.send({ run: operation, draft });
      await until(() => !server.running, 'the server has killed itself');
      const { versions } = await check();
      if (operation === 'version') assert.equal(versions.length, before + (step === 'version:committed' ? 1 : 0));

      await server.start();
      await server.run({ run: 'version', draft });
      await server.run({ run: 'fold', draft });
      const { stored, typed } = await finish();
      assert.deepEqual(typed.filter((word) => !stored.has(word)), []);
      assert.deepEqual(server.failures, []);
    });
  }
}

for (const step of steps.restore) {
  test(`killed while restoring a version, at ${step}`, async (t) => {
    const { draft, ana, server, confirmed, check, finish } = await setUp(t);
    await until(() => confirmed().length > 20, 'some words are confirmed');
    await server.run({ run: 'version', draft });
    const version = (await listVersions(database, draft)).at(-1)!.id;
    await pause(60);
    server.send({ run: 'crash', at: step });
    server.send({ run: 'restore', draft, version, author: ana });
    await until(() => !server.running, 'the server has killed itself');

    // It happened completely or not at all: the tree, the text, and the version made first.
    const { versions } = await check();
    const restored = step === 'restore:committed';
    assert.equal((await loadDraft(database, draft)).revision, restored ? 2 : 1);
    assert.deepEqual(versions.slice(2).map(({ reason }) => reason), restored ? ['restoring'] : []);
    await server.start();
    const { stored, typed } = await finish();
    const history = new Set((await Promise.all(versions.map(({ id }) => readVersion(database.pool, draft, id))))
      .flatMap(({ texts }) => wordsOf(texts.get(scene)!)));
    assert.deepEqual(typed.filter((word) => !stored.has(word) && !(restored && history.has(word))), []);
  });
}

const kills = Number(process.env.KILLS ?? 20);
test('killed at random moments, over and over, while people type', { timeout: 30_000 + kills * 2000 }, async (t) => {
  const { draft, server, confirmed, check, finish } = await setUp(t, 20);
  for (let kill = 0; kill < kills; kill++) {
    const before = confirmed().length;
    server.send({ run: 'housekeeping', draft });
    await until(() => confirmed().length > before, 'more is confirmed');
    await pause(Math.random() * 200);
    await server.kill();
    await check();
    await server.start();
  }
  const { stored, typed } = await finish();
  assert.deepEqual([...stored].sort(), typed.sort());
  assert.deepEqual(server.failures, []);
  const { rows: [row] } = await database.pool.query<{ edits: number; folded: number }>(
    'select count(*)::integer as edits, (count(*) filter (where folded))::integer as folded from text_edit where draft = $1', [draft]);
  t.diagnostic(`${kills} kills, ${typed.length} words, ${(await listVersions(database, draft)).length} versions, ${row!.folded} of ${row!.edits} edits folded`);
});

test('the database is killed while people type', async (t) => {
  const { draft, server, confirmed, check, finish } = await setUp(t);
  for (let kill = 0; kill < 3; kill++) {
    const before = confirmed().length;
    await until(() => confirmed().length > before + 20, 'more is confirmed');
    await server.run({ run: 'version', draft });
    await postgres.kill();
    await pause(100);
    await postgres.start();
    await check();
    server.authors.forEach((author) => author.resend()); // What failed meanwhile. Storing an edit twice is harmless.
  }
  const { stored, typed } = await finish();
  assert.deepEqual([...stored].sort(), typed.sort());
  assert(server.failures.length > 0, 'some saves failed, and were not confirmed');
});
