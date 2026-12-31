import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import type { Item, ModelClient, ModelRequest } from '../../agent/loop.ts';
import { DraftClient } from './client.ts';
import { Database } from './database.ts';
import { runAgent } from './run.ts';
import type { RunOptions } from './run.ts';
import { startServer } from './server.ts';
import { DraftStore } from './store.ts';
import { earnest, pause, storedDocument, until } from './test-support.ts';

/** Stage 4: a whole run, with a scripted stand-in for the model. */

let database: Database;
before(async () => { database = await Database.create(); });
after(async () => { await database.remove(); });
console.error = () => undefined;

type Json = any;
const start = await earnest();
const acts = (start.tree as Json).script.acts as Json[];
const [first] = acts[0].scenes as Json[];
const lines: string = first.text.$text;
const scene = 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage';
let drafts = 0;

const say = (text: string): Item[] => [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] }];
let calls = 0;
const call = (name: string, args: unknown): Item => ({ type: 'function_call', call_id: `call-${++calls}`, name, arguments: JSON.stringify(args) });
const read = (address: string) => [call('read', { address })];
const edit = (...operations: unknown[]) => [call('edit', { operations })];
const replaceText = (find: string, replace: string) => ({ op: 'replaceText', field: `${scene}/text`, find, replace });

type Step = Item[] | ((request: ModelRequest) => Item[] | Promise<Item[]>);
function scripted(...steps: Step[]): ModelClient & { readonly requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  return {
    requests,
    async create(request) {
      requests.push(structuredClone(request));
      const step = steps[requests.length - 1];
      assert.ok(step, `The model was asked ${requests.length} times.`);
      return { output: typeof step === 'function' ? await step(request) : step };
    },
  };
}

async function setUp(t: TestContext) {
  const draft = `run-${++drafts}`;
  const store = new DraftStore(database.url);
  await store.createTables();
  await store.createDraft(draft, start.tree, start.texts);
  const server = await startServer(store);
  const ana = new DraftClient({ url: server.url, draft, author: 'Ana' });
  t.after(async () => {
    ana.destroy();
    await server.stop();
    await store.close();
  });
  await until(() => ana.online && ana.text(lines).length > 0, 'Ana has the draft');
  let runs = 0;
  return {
    draft, store, server, ana,
    run: (client: ModelClient, request: string, more: Partial<RunOptions> = {}) =>
      runAgent({ store, server, client, draft, request, id: `${draft}-${++runs}`, author: 'Agent', instructions: 'Help.', ...more }),
    /** Ana changes words, and they are saved. */
    write: async (find: string, insertion: string) => {
      const at = ana.text(lines).toString().indexOf(find);
      assert.ok(at >= 0, `"${find}" is there`);
      ana.text(lines).delete(at, find.length);
      ana.text(lines).insert(at, insertion);
      await until(() => ana.saved, 'Ana is saved');
    },
    words: async () => (await storedDocument(store, draft)).getText(lines).toString(),
  };
}

test('if nobody else edits, the work lands without a second run', async (t) => {
  const { draft, store, ana, run, words } = await setUp(t);
  const client = scripted(read(`${scene}/text`), edit(replaceText('polite', 'proper')), say('Done.'));
  const result = await run(client, 'Make Lane sound more formal.');
  assert.deepEqual([result.status, result.answer, result.landing!.conflicts, result.totals.checks], ['landed', 'Done.', [], []]);
  assert.match(await words(), /proper to listen/);
  await until(() => /proper to listen/.test(ana.text(lines).toString()), 'Ana sees it');
  assert.equal(await store.runStatus(`${draft}-1`), 'landed');
  assert.deepEqual(client.requests[0]!.tools.map(({ name }) => name), ['outline', 'read', 'search', 'more', 'describe', 'edit']);
});

test('a question changes nothing, and lands nothing', async (t) => {
  const { draft, store, run } = await setUp(t);
  const { revision } = await store.load(draft);
  const result = await run(scripted(read(scene), say('It is about cucumber sandwiches.')), 'What is I.1 about?');
  assert.deepEqual([result.status, result.answer, result.landing], ['answered', 'It is about cucumber sandwiches.', undefined]);
  assert.equal((await store.load(draft)).revision, revision);
});

test('a second run sees both sides\' changes, and settles what the merge could not', async (t) => {
  const { run, write, words } = await setUp(t);
  const client = scripted(
    read(`${scene}/text`),
    async () => {
      await write('polite to listen', 'polite to eavesdrop'); // The same speech as the agent changes.
      await write('piano', 'pianoforte'); // Somewhere else.
      return edit(replaceText('I didn\'t think it polite to listen, sir.', 'I make it a rule never to hear, sir.'), replaceText('forte.', 'strength.'));
    },
    say('Lane is more formal.'),
    // The second run, in a new conversation.
    read(`${scene}/text`),
    edit(replaceText('I didn\'t think it polite to eavesdrop, sir.', 'I make it a rule never to eavesdrop, sir.')),
    say('Lane is more formal. I kept "eavesdrop".'),
  );
  const result = await run(client, 'Make Lane sound more formal.');
  assert.equal(result.status, 'landed');
  assert.deepEqual(result.conflicts.map(({ kind }) => kind), ['text']);
  assert.deepEqual(result.landing!.conflicts, []);
  assert.match(await words(), /pianoforte[^]*never to eavesdrop, sir\.[^]*strength\./);

  const prompt = String(client.requests[3]!.input[0]!.content);
  assert.equal(client.requests[3]!.input.length, 1);
  for (const expected of ['> Make Lane sound more formal.', '"Lane is more formal."', 'pianoforte', 'could not be combined', 'never to hear', 'polite to eavesdrop', `${scene}/text`]) {
    assert.ok(prompt.includes(expected), `The second run is told ${expected}`);
  }
});

test('what someone writes during a check is checked too, but not for ever', async (t) => {
  const { run, write, words } = await setUp(t);
  const client = scripted(
    async () => { await write('piano', 'pianoforte'); return read(`${scene}/text`); },
    edit(replaceText('polite', 'proper')),
    say('Done.'),
    async () => { await write('cucumber', 'watercress'); return say('Nothing to fix.'); },
    async () => { await write('Half-Moon Street', 'Full-Moon Street'); return read(`${scene}/text`); },
    edit(replaceText('watercress', 'cress')), // The agent may change what the author has just written.
    say('Shortened one word.'),
  );
  const result = await run(client, 'Make Lane sound more formal.');
  assert.deepEqual([result.status, result.answer, result.totals.checks.length, result.landing!.conflicts], ['landed', 'Shortened one word.', 2, []]);
  assert.match(await words(), /Full-Moon Street[^]*pianoforte[^]*proper to listen[^]*the cress/);
  // Each check is told only what is new.
  const [first_, second_] = [3, 4].map((index) => String(client.requests[index]!.input[0]!.content)) as [string, string];
  assert.ok(first_.includes('pianoforte') && !first_.includes('watercress'));
  assert.ok(second_.includes('watercress') && !/^\+.*pianoforte/m.test(second_));
  assert.ok(second_.includes('"Done."'), 'A check that changed nothing leaves the first answer.');
});

test('after Stop, the model is not asked again, and nothing lands', async (t) => {
  for (const during of ['work', 'check'] as const) {
    const { draft, store, run, write, words } = await setUp(t);
    let refused = true;
    const stop = async () => { assert.ok(await store.endRun(`${draft}-1`, 'stopped')); };
    const client = scripted(
      async () => { if (during === 'work') await stop(); else await write('piano', 'pianoforte'); return edit(replaceText('polite', 'proper')); },
      ...(during === 'work' ? [] : [
        read(scene), edit(replaceText('polite', 'proper')), say('Done.'),
        async () => { await stop(); return read(scene); },
      ]),
      () => { refused = false; return say('Too late.'); },
    );
    const result = await run(client, 'Make Lane sound more formal.');
    assert.deepEqual([result.status, result.landing], ['stopped', undefined]);
    assert.ok(refused, 'The model was not asked again.');
    assert.match(await words(), /polite to listen/);
    assert.equal(await store.runStatus(`${draft}-1`), 'stopped');
    assert.equal(await store.endRun(`${draft}-1`, 'stopped'), false, 'It has already ended.');
  }
});

test('when Stop and landing meet, exactly one of them wins', async (t) => {
  const { draft, store, server, words } = await setUp(t);
  const outcomes = { landed: 0, stopped: 0 };
  for (let round = 0; round < 40; round++) {
    const id = `race-${round}`;
    const base = await store.startRun(draft, { id, author: 'Agent', request: 'Race.' });
    const from = await store.loadVersion(base);
    const work = await store.saveWork(draft, base, 'Agent', { ...from, texts: new Map(from.texts).set(lines, `Round ${round}.\n${from.texts.get(lines)}`) });
    const landing = server.land(draft, { id, run: id, work, author: 'Agent' }).then(() => true, () => false);
    await pause(Math.random() * 12);
    const stopped = await store.endRun(id, 'stopped');
    const landed = await landing;
    assert.notEqual(landed, stopped);
    assert.equal((await words()).includes(`Round ${round}.`), landed);
    assert.equal(await store.runStatus(id), landed ? 'landed' : 'stopped');
    outcomes[landed ? 'landed' : 'stopped']++;
  }
  t.diagnostic(JSON.stringify(outcomes));
  assert.ok(outcomes.landed > 0 && outcomes.stopped > 0, 'Both happened.');
});

test('two agents at once: the second to finish checks its work against the first', async (t) => {
  const { run, words } = await setUp(t);
  const { promise: firstLanded, resolve } = Promise.withResolvers<void>();
  const slow = scripted(
    read(`${scene}/text`),
    async () => { await firstLanded; return edit(replaceText('Lane?', 'Merriman?')); },
    say('Renamed.'), read(`${scene}/text`), say('Renamed. Nothing else to fix.'),
  );
  const quick = scripted(read(`${scene}/text`), edit(replaceText('polite', 'proper')), say('Done.'));
  const [second, firstResult] = await Promise.all([run(slow, 'Rename Lane to Merriman.'), run(quick, 'Make Lane formal.').then((result) => { resolve(); return result; })]);
  assert.deepEqual([firstResult.status, second.status], ['landed', 'landed']);
  assert.match(String(slow.requests[3]!.input[0]!.content), /proper/);
  assert.match(await words(), /Merriman\?[^]*proper to listen/);
});

test('if the model fails or runs out of steps, nothing lands', async (t) => {
  const { draft, store, run, words } = await setUp(t);
  await assert.rejects(run(scripted(edit(replaceText('polite', 'proper')), () => { throw new Error('No answer.'); }), 'Help.'), /No answer/);
  await assert.rejects(run(scripted(read(scene), read(scene)), 'Help.', { maxSteps: 2 }), /did not finish/);
  assert.match(await words(), /polite to listen/);
  assert.deepEqual([await store.runStatus(`${draft}-1`), await store.runStatus(`${draft}-2`)], ['failed', 'failed']);
});
