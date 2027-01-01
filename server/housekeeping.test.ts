import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import * as Y from 'yjs';
import { edit, newDraft, pause, save, scene, small, storedDocument, storedText } from '../tests/support/drafts.ts';
import { TestPostgres } from '../tests/support/postgres.ts';
import { Database } from './database.ts';
import type { Queryable } from './database.ts';
import { loadDraft } from './drafts.ts';
import { measureEdit } from './edits.ts';
import { startHousekeeping, tidy } from './housekeeping.ts';
import { report } from './stats.ts';
import { Timings } from './timings.ts';
import { listVersions, readVersion, restoreVersion } from './versions.ts';

let postgres: TestPostgres;
before(async () => { postgres = await TestPostgres.create(); });
after(async () => { await postgres.remove(); });

async function setUp(t: TestContext, words = '') {
  const database = new Database(postgres.url);
  t.after(() => database.close());
  await database.migrate();
  const ids = await newDraft(database, { ...small, texts: new Map([[scene, words]]) });
  const { draft, ana } = ids;
  const document = await storedDocument(database, draft);
  const text = document.getText(scene);
  return {
    database, ...ids, text, document,
    change: (work: () => void) => save(database, draft, ana, edit(document, work)),
    reasons: async () => (await listVersions(database, draft)).map(({ reason }) => reason),
    /** As if everything so far had happened earlier. */
    wait: (minutes: number) => database.pool.query(`update text_edit set saved_at = saved_at - $2 * interval '1 minute' where draft = $1`, [draft, minutes]),
  };
}

test('an edit is measured by what it newly adds and deletes', () => {
  const server = new Y.Doc();
  server.getText(scene).insert(0, 'The bell rings twice.');
  const browser = new Y.Doc();
  Y.applyUpdate(browser, Y.encodeStateAsUpdate(server));
  const text = browser.getText(scene);
  const sent: Uint8Array[] = [];
  const send = (work: () => void) => {
    const update = edit(browser, work);
    sent.push(update);
    const size = measureEdit(server, update);
    Y.applyUpdate(server, update);
    return [size.added, size.deleted];
  };
  assert.deepEqual(send(() => text.insert(4, 'old ')), [4, 0]);
  assert.deepEqual(send(() => text.delete(4, 3)), [0, 3]);
  assert.deepEqual(send(() => { text.delete(0, 3); text.insert(0, 'A 🎭'); text.delete(text.length - 7, 6); }), [4, 9]);
  assert.deepEqual(send(() => { text.insert(0, 'gone'); text.delete(0, 4); }), [0, 0], 'what nobody else ever saw');
  const left = text.length;
  assert.deepEqual(send(() => text.delete(0, left)), [0, left]);
  // After a reconnection, a browser may repeat everything.
  for (const update of [...sent, Y.encodeStateAsUpdate(browser)]) assert.deepEqual(measureEdit(server, update), { added: 0, deleted: 0 });
});

test('a version is saved after a pause, once, and not while nothing happens', async (t) => {
  const { database, text, change, reasons, wait } = await setUp(t);
  await tidy(database);
  assert.deepEqual(await reasons(), ['created']);
  await change(() => text.insert(0, 'one '));
  await wait(4);
  await tidy(database);
  assert.deepEqual(await reasons(), ['created']);
  await wait(1);
  await tidy(database);
  await tidy(database);
  assert.deepEqual(await reasons(), ['created', 'paused']);
  await wait(600);
  await tidy(database);
  assert.deepEqual(await reasons(), ['created', 'paused']);
});

test('people who keep writing get a version every 15 minutes', async (t) => {
  const { database, text, change, reasons, wait } = await setUp(t);
  for (let minute = 0; minute < 40; minute++) {
    await change(() => text.insert(text.length, `m${minute} `));
    await wait(1);
    await tidy(database);
  }
  assert.deepEqual(await reasons(), ['created', 'writing', 'writing']);
});

test('deleting a lot at once saves what was there, and deleting a little does not', async (t) => {
  const words = 'Something that could never be written again. '.repeat(10);
  const { database, draft, text, change, reasons } = await setUp(t);
  await change(() => text.insert(0, words));
  await change(() => text.delete(0, 199));
  assert.deepEqual(await reasons(), ['created']);
  await change(() => text.delete(0, text.length));
  assert.deepEqual(await reasons(), ['created', 'deleting']);
  const last = (await listVersions(database, draft)).at(-1)!;
  assert.equal((await readVersion(database.pool, draft, last.id)).texts.get(scene), words.slice(199));
  assert.equal(await storedText(database, draft), '');
});

test('a draft with many edits is folded after its next version', async (t) => {
  const { database, draft, ana, text, change, wait } = await setUp(t);
  await change(() => text.insert(0, 'kept '));
  const empty = Buffer.from(Y.encodeStateAsUpdate(new Y.Doc()));
  const fill = (count: number) => database.pool.query(
    'insert into text_edit (draft, author, added, deleted, data) select $1, $2, 0, 0, $3 from generate_series(1, $4)', [draft, ana, empty, count]);
  const loaded = async () => (await loadDraft(database, draft)).updates.length;
  await fill(9_997);
  await wait(5);
  await tidy(database);
  assert.equal(await loaded(), 9_999);
  await fill(1);
  await wait(5);
  await tidy(database);
  assert.equal(await loaded(), 1);
  assert.equal(await storedText(database, draft), 'kept ');
});

test('housekeeping starts with what was due, outlives a failure, and stops', async (t) => {
  const { database, text, change, reasons, wait } = await setUp(t);
  const broken = await setUp(t);
  for (const each of [broken, { change, text, wait }]) {
    await each.change(() => each.text.insert(0, 'one '));
    await each.wait(10);
  }
  const log = t.mock.method(console, 'error', () => undefined);
  await database.pool.query(`update draft set tree = 'not JSON' where id = $1`, [broken.draft]);
  const stop = startHousekeeping(database, 20);
  for (let tries = 0; tries < 200 && (await reasons()).length < 2; tries++) await pause(10);
  assert.deepEqual(await reasons(), ['created', 'paused']);
  await change(() => text.insert(0, 'two '));
  await wait(10);
  for (let tries = 0; tries < 200 && (await reasons()).length < 3; tries++) await pause(10);
  await stop();
  assert.deepEqual(await reasons(), ['created', 'paused', 'paused']);
  assert.deepEqual(await broken.reasons(), ['created']);
  assert(log.mock.calls.every(({ arguments: [message] }) => String(message).includes(broken.draft)));
  assert(log.mock.callCount() > 0);
  await change(() => text.insert(0, 'three '));
  await wait(10);
  await pause(60);
  assert.equal((await reasons()).length, 3, 'nothing happens after it stops');
  await database.pool.query('delete from text_edit where draft = $1 and version is null', [broken.draft]); // For the tests that follow.
});

test('timings give the middle, the slowest, and only what succeeded', async () => {
  const rows: unknown[][] = [];
  const timings = new Timings({ query: async (_: string, values: unknown[]) => { rows.push(values); } } as unknown as Queryable);
  for (const ms of [60, 1, 20]) await timings.time('load', () => pause(ms));
  await assert.rejects(timings.time('load', async () => { throw new Error('No.'); }));
  await timings.save(true);
  await timings.save(true);
  assert.equal(rows.length, 1);
  const [work, , count, median, slow, slowest] = rows[0] as [string, Date, number, number, number, number];
  assert.deepEqual([work, count], ['load', 3]);
  assert(median >= 15 && median < 55 && slow >= 55 && slowest === slow, String([median, slow, slowest]));
});

test('the report counts edits, versions, and times, and shows nobody\'s words', async (t) => {
  const { database, draft, ana, text, change, wait } = await setUp(t, 'A secret beginning. ');
  await database.pool.query('delete from timing');
  await wait(60);
  await change(() => text.insert(0, 'A secret. '));
  await wait(60);
  await change(() => text.insert(0, 'Another secret. '));
  await change(() => text.delete(0, 8));
  await wait(5);
  await tidy(database);
  const [first] = await listVersions(database, draft);
  await restoreVersion(database, draft, first!.id, ana);
  await database.timings.save();
  assert.deepEqual((await report(database)).timings, [], 'not before an hour has passed');
  await database.timings.save(true);

  const { edits, versions, sizes, timings } = await report(database);
  const row = edits.find((each) => each.draft === draft)!;
  assert.deepEqual([row.edits, row.folded, row.added, row.deleted], [5, 0, 26, 26]);
  assert.equal(row['hours of writing'], 0.25, 'three periods of 5 minutes: an hour ago, 5 minutes ago, and now');
  assert((row['KB an hour'] as number) >= 0);
  assert(versions.some(({ reason }) => reason === 'paused'));
  assert(sizes.length === 4 && sizes.every((size) => (size['KB on disk'] as number) > 0));
  const saves = timings.find(({ work }) => work === 'save')!;
  assert.equal(saves.times, 3);
  assert((saves['slowest ms'] as number) >= (saves['usual ms'] as number));

  const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(new URL('stats.ts', import.meta.url))],
    { env: { ...process.env, DATABASE_URL: postgres.url } });
  assert.match(stdout, /Edits, for the 20 largest drafts[^]*Versions, by why[^]*paused[^]*Storage[^]*How long work takes[^]*restore/);
  assert.doesNotMatch(stdout, /secret|A project/);
});
