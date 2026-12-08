import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Connection, RowDataPacket } from 'mysql2/promise';
import { withDolt } from './runtime.ts';
import { childrenOf, ids, moveBeat, nodeById, readStory, seedStory, updateText } from './story.ts';

interface HashRow extends RowDataPacket {
  hash: string;
}

interface HistoryEntry {
  commit_hash: string;
  message: string;
}

interface DiffRow extends RowDataPacket {
  diff_type: string;
  from_node_id: string | null;
  to_node_id: string | null;
  from_field_key: string | null;
  to_field_key: string | null;
  from_pos: string | null;
  to_pos: string | null;
  from_text_value: string | null;
  to_text_value: string | null;
  from_ref_id: string | null;
  to_ref_id: string | null;
}

async function commit(db: Connection, message: string): Promise<string> {
  await db.query('CALL DOLT_ADD(?)', ['.']);
  await db.query('CALL DOLT_COMMIT(?, ?, ?, ?)', [
    '-m', message, '--author', 'Story spike <story-spike@example.invalid>',
  ]);
  const [rows] = await db.query<HashRow[]>("SELECT DOLT_HASHOF('HEAD') AS hash");
  assert(rows[0]);
  assert.match(rows[0].hash, /^[0-9a-v]{32}$/);
  return rows[0].hash;
}

async function history(db: Connection): Promise<HistoryEntry[]> {
  const [rows] = await db.query<(HistoryEntry & RowDataPacket)[]>(
    'SELECT commit_hash, message FROM dolt_log',
  );
  return rows.map(({ commit_hash, message }) => ({ commit_hash, message }));
}

async function assertClean(db: Connection): Promise<void> {
  const [rows] = await db.query<RowDataPacket[]>('SELECT * FROM dolt_status');
  assert.deepEqual(rows, [], 'Working set must be clean.');
}

async function diff(db: Connection, from: string, to: string): Promise<DiffRow[]> {
  const [rows] = await db.query<DiffRow[]>(
    `SELECT diff_type, from_node_id, to_node_id, from_field_key, to_field_key,
            from_pos, to_pos, from_text_value, to_text_value, from_ref_id, to_ref_id
     FROM DOLT_DIFF(?, ?, 'entry')
     ORDER BY diff_type, from_node_id, to_node_id, from_field_key, to_field_key`,
    [from, to],
  );
  return rows;
}

async function demonstrate(db: Connection, directory: string): Promise<void> {
  await db.query('CREATE DATABASE original');
  await db.query('USE original');
  const [branches] = await db.query<(RowDataPacket & { branch: string })[]>(
    'SELECT ACTIVE_BRANCH() AS branch',
  );
  assert(branches[0]);
  if (branches[0].branch !== 'main') {
    await db.query('CALL DOLT_CHECKOUT(?, ?)', ['-b', 'main']);
  }
  await seedStory(db);
  const initial = await readStory(db);
  assert.equal(initial.length, 6);
  assert.deepEqual(childrenOf(initial, ids.project), [ids.arrival, ids.discovery]);
  assert.deepEqual(childrenOf(initial, ids.arrival), [ids.boat, ids.key]);
  assert.deepEqual(childrenOf(initial, ids.discovery), [ids.door]);
  const initialHash = await commit(db, 'Seed The Salt House');
  const originalHistory = await history(db);
  assert.equal(originalHistory[0]?.commit_hash, initialHash);
  await assertClean(db);
  console.log(`Initial revision: ${initialHash}`);

  const remoteDirectory = join(directory, 'file-remote');
  await mkdir(remoteDirectory);
  const source = pathToFileURL(remoteDirectory).href;
  await db.query('CALL DOLT_REMOTE(?, ?, ?)', ['add', 'local', source]);
  await db.query('CALL DOLT_PUSH(?, ?)', ['local', 'main']);
  await db.query('CALL DOLT_CLONE(?, ?, ?, ?)', ['-b', 'main', source, 'story_clone']);
  await db.query('USE story_clone');
  assert.deepEqual(await readStory(db), initial);
  assert.deepEqual(await history(db), originalHistory);
  await assertClean(db);

  await db.query('CALL DOLT_CHECKOUT(?, ?)', ['-b', 'alternate']);
  const revisedProse = "Maya steps off the boat. 'Who's there?' she asks.\nThe fog gives no answer.";
  await updateText(db, ids.boat, 'text', revisedProse);
  await updateText(db, ids.arrival, 'title', 'Arrival in the Fog');
  const beforeFailedMove = await readStory(db);
  await assert.rejects(
    moveBeat(db, ids.key, ids.arrival, ids.discovery, 'c'),
    /duplicate/i,
    'An occupied position must reject the move and roll back its deletion.',
  );
  assert.deepEqual(await readStory(db), beforeFailedMove);
  await assert.rejects(
    moveBeat(db, 'missing-beat', ids.arrival, ids.discovery, 'a'), /must exist/,
  );
  await assert.rejects(updateText(db, ids.arrival, 'missing-field', 'Oops'), /exactly one/);
  await moveBeat(db, ids.key, ids.arrival, ids.discovery, 'a');

  const expected = structuredClone(initial);
  nodeById(expected, ids.boat).fields.text = revisedProse;
  nodeById(expected, ids.arrival).fields.title = 'Arrival in the Fog';
  nodeById(expected, ids.arrival).fields.children = [{ ref: ids.boat }];
  nodeById(expected, ids.discovery).fields.children = [{ ref: ids.key }, { ref: ids.door }];
  assert.deepEqual(await readStory(db), expected);

  const workingDiff = await diff(db, initialHash, 'WORKING');
  assert.equal(workingDiff.length, 4, 'Two field edits and a move must change four rows.');
  assert.deepEqual(
    workingDiff.map((row) => row.diff_type).sort(),
    ['added', 'modified', 'modified', 'removed'],
  );
  const added = workingDiff.find((row) => row.diff_type === 'added');
  const removed = workingDiff.find((row) => row.diff_type === 'removed');
  assert(added && removed);
  assert.equal(added.to_node_id, ids.discovery);
  assert.equal(added.to_field_key, 'children');
  assert.equal(added.to_pos, 'a');
  assert.equal(added.to_ref_id, ids.key);
  assert.equal(removed.from_node_id, ids.arrival);
  assert.equal(removed.from_field_key, 'children');
  assert.equal(removed.from_pos, 'c');
  assert.equal(removed.from_ref_id, ids.key);
  const [nodeDiff] = await db.query<RowDataPacket[]>(
    "SELECT * FROM DOLT_DIFF(?, 'WORKING', 'node')", [initialHash],
  );
  assert.deepEqual(nodeDiff, [], 'Moving a beat must preserve every node identity.');
  console.log('Working diff (the move is a removed reference plus an added reference):');
  const label = (id: string | null) => Object.entries(ids).find(([, value]) => value === id)?.[0];
  for (const row of workingDiff) {
    const node = label(row.to_node_id ?? row.from_node_id);
    const key = row.to_field_key ?? row.from_field_key;
    const pos = row.to_pos ?? row.from_pos;
    const before = row.from_text_value ?? label(row.from_ref_id) ?? null;
    const after = row.to_text_value ?? label(row.to_ref_id) ?? null;
    console.log(`  ${row.diff_type} ${node}.${key}[${pos}]: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
  }

  const editedHash = await commit(db, 'Hide the clue in the discovery scene');
  assert.notEqual(editedHash, initialHash);
  assert.deepEqual(await diff(db, initialHash, editedHash), workingDiff);
  await assertClean(db);
  assert.deepEqual(await readStory(db, initialHash), initial);
  assert.deepEqual(await readStory(db, editedHash), expected);
  const alternateHistory = await history(db);
  assert.equal(alternateHistory[0]?.commit_hash, editedHash);
  assert.deepEqual(alternateHistory.slice(1), originalHistory);

  await db.query('CALL DOLT_CHECKOUT(?)', ['main']);
  assert.deepEqual(await readStory(db), initial);
  assert.deepEqual(await history(db), originalHistory);
  await assertClean(db);
  await db.query('USE original');
  assert.deepEqual(await readStory(db), initial);
  assert.deepEqual(await history(db), originalHistory);
  await assertClean(db);

  await db.query('USE story_clone');
  await db.query('CALL DOLT_BRANCH(?, ?)', ['from-initial', initialHash]);
  await db.query('CALL DOLT_CHECKOUT(?)', ['from-initial']);
  assert.deepEqual(await readStory(db), initial);
  assert.deepEqual(await history(db), originalHistory);
  await assertClean(db);
  await updateText(db, ids.discovery, 'title', 'A Different Discovery');
  const thirdHash = await commit(db, 'Explore a different discovery from the initial revision');
  const thirdExpected = structuredClone(initial);
  nodeById(thirdExpected, ids.discovery).fields.title = 'A Different Discovery';
  assert.deepEqual(await readStory(db, thirdHash), thirdExpected);
  const thirdHistory = await history(db);
  assert.equal(thirdHistory[0]?.commit_hash, thirdHash);
  assert.deepEqual(thirdHistory.slice(1), originalHistory);
  await db.query('CALL DOLT_CHECKOUT(?)', ['alternate']);
  assert.deepEqual(await readStory(db), expected);
  assert.deepEqual(await history(db), alternateHistory);
  await db.query('CALL DOLT_CHECKOUT(?)', ['main']);
  assert.deepEqual(await readStory(db), initial);
  assert.deepEqual(await history(db), originalHistory);
  await db.query('USE original');
  assert.deepEqual(await readStory(db), initial);
  assert.deepEqual(await history(db), originalHistory);
  await assertClean(db);

  console.log('Original history:');
  console.table(originalHistory);
  console.log('Alternate history:');
  console.table(alternateHistory);
  console.log(`Historical branch revision: ${thirdHash}`);
  console.log('All assertions passed: clone, edits, rollback, diffs, isolation, history, and branching.');
}

try {
  const directory = await mkdtemp(join(tmpdir(), 'cold-open-dolt-'));
  console.log(`Preserved spike databases and server log: ${directory}`);
  await withDolt(directory, (db) => demonstrate(db, directory));
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
