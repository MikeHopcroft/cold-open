import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Connection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { childrenOf, commitStory, headHash, ids, moveBeat, nodeById, readStory, updateText } from './story.ts';
import { withStory } from './test-support.ts';

interface MergeRow extends RowDataPacket {
  fast_forward: number;
  conflicts: number;
}

interface ConflictRow extends RowDataPacket {
  base_node_id: string;
  base_field_key: string;
  base_pos: string;
  base_text_value: string;
  our_node_id: string;
  our_field_key: string;
  our_pos: string;
  our_text_value: string;
  their_node_id: string;
  their_field_key: string;
  their_pos: string;
  their_text_value: string;
}

async function startMerge(db: Connection): Promise<MergeRow> {
  await db.beginTransaction();
  const [results] = await db.query<MergeRow[]>(
    'CALL DOLT_MERGE(?, ?)', ['--no-commit', 'theirs'],
  );
  const result = results[0];
  assert(result, 'Merge must return its status.');
  assert.equal(result.fast_forward, 0, 'Both branches must have diverged.');
  return result;
}

async function finishMerge(db: Connection, ours: string, theirs: string): Promise<void> {
  const hash = await commitStory(db, 'Merge story timelines');
  assert.notEqual(hash, ours);
  assert.notEqual(hash, theirs);
  assert.equal(await headHash(db, 'HEAD^1'), ours);
  assert.equal(await headHash(db, 'HEAD^2'), theirs);
  for (const table of ['dolt_status', 'dolt_conflicts', 'dolt_schema_conflicts', 'dolt_constraint_violations']) {
    const [rows] = await db.query<RowDataPacket[]>('SELECT * FROM ??', [table]);
    assert.deepEqual(rows, [], `${table} must be empty after the resolved merge.`);
  }
}

test('different fields on the same node merge without losing either change', async () => {
  await withStory(async ({ db, initial, initialHash, openSession }) => {
    await db.query('CALL DOLT_BRANCH(?, ?)', ['ours', initialHash]);
    await db.query('CALL DOLT_BRANCH(?, ?)', ['theirs', initialHash]);
    const ours = await openSession('ours');
    const theirs = await openSession('theirs');
    await updateText(ours, ids.arrival, 'title', 'A Quieter Arrival');
    const oursHash = await commitStory(ours, 'Rename arrival');
    await theirs.query(
      `INSERT INTO entry (node_id, field_key, pos, type, text_value)
       VALUES (?, 'notes', '', 'text', ?)`,
      [ids.arrival, 'Keep the lighthouse out of sight.'],
    );
    const theirsHash = await commitStory(theirs, 'Add scene notes');
    const source = await readStory(theirs);
    const merge = await startMerge(ours);
    assert.equal(merge.conflicts, 0);
    assert.equal(await headHash(ours), oursHash, '--no-commit must leave HEAD unchanged.');
    const expected = structuredClone(initial);
    nodeById(expected, ids.arrival).fields.title = 'A Quieter Arrival';
    nodeById(expected, ids.arrival).fields.notes = 'Keep the lighthouse out of sight.';
    assert.deepEqual(await readStory(ours), expected);
    await finishMerge(ours, oursHash, theirsHash);
    assert.deepEqual(await readStory(ours, await headHash(ours)), expected);
    assert.deepEqual(await readStory(theirs), source);
    assert.equal(await headHash(theirs), theirsHash);
    assert.deepEqual(await readStory(db), initial);
    assert.equal(await headHash(db), initialHash);
  });
});

test('competing prose edits expose base/ours/theirs, reject an unresolved commit, and allow explicit resolution', async () => {
  await withStory(async ({ db, initial, initialHash, openSession }) => {
    await db.query('CALL DOLT_BRANCH(?, ?)', ['ours', initialHash]);
    await db.query('CALL DOLT_BRANCH(?, ?)', ['theirs', initialHash]);
    const ours = await openSession('ours');
    const theirs = await openSession('theirs');
    const ourText = 'Maya hears a bell in the fog.';
    const theirText = 'Maya waits until the fog clears.';
    await updateText(ours, ids.boat, 'text', ourText);
    const oursHash = await commitStory(ours, 'Hear a bell');
    await updateText(theirs, ids.boat, 'text', theirText);
    const theirsHash = await commitStory(theirs, 'Wait for clear weather');
    const ourStory = await readStory(ours);
    const theirStory = await readStory(theirs);
    assert.equal((await startMerge(ours)).conflicts, 1);
    const [conflicts] = await ours.query<ConflictRow[]>(
      `SELECT base_node_id, base_field_key, base_pos, base_text_value,
              our_node_id, our_field_key, our_pos, our_text_value,
              their_node_id, their_field_key, their_pos, their_text_value
       FROM dolt_conflicts_entry`,
    );
    assert.equal(conflicts.length, 1);
    assert.deepEqual(conflicts.map((row) => ({ ...row })), [{
      base_node_id: ids.boat, base_field_key: 'text', base_pos: '',
      base_text_value: nodeById(initial, ids.boat).fields.text,
      our_node_id: ids.boat, our_field_key: 'text', our_pos: '', our_text_value: ourText,
      their_node_id: ids.boat, their_field_key: 'text', their_pos: '', their_text_value: theirText,
    }]);
    assert.equal(await headHash(ours), oursHash);
    await assert.rejects(ours.commit(), /conflict/i);
    await ours.rollback();
    assert.equal(await headHash(ours), oursHash);
    assert.deepEqual(await readStory(ours), ourStory, 'Failed SQL commit must roll back the merge.');

    assert.equal((await startMerge(ours)).conflicts, 1);
    const resolvedText = 'Maya waits in the fog, listening for a second bell.';
    await updateText(ours, ids.boat, 'text', resolvedText);
    const [resolved] = await ours.query<ResultSetHeader>(
      `DELETE FROM dolt_conflicts_entry
       WHERE our_node_id = ? AND our_field_key = 'text' AND our_pos = ''`,
      [ids.boat],
    );
    assert.equal(resolved.affectedRows, 1);
    await finishMerge(ours, oursHash, theirsHash);
    const expected = structuredClone(initial);
    nodeById(expected, ids.boat).fields.text = resolvedText;
    assert.deepEqual(await readStory(ours, await headHash(ours)), expected);
    assert.deepEqual(await readStory(theirs), theirStory);
    assert.equal(await headHash(theirs), theirsHash);
    assert.deepEqual(await readStory(db), initial);
    assert.equal(await headHash(db), initialHash);
  });
});

test('moving a beat on one branch and editing its prose on another preserves both changes', async () => {
  await withStory(async ({ db, initial, initialHash, openSession }) => {
    await db.query('CALL DOLT_BRANCH(?, ?)', ['ours', initialHash]);
    await db.query('CALL DOLT_BRANCH(?, ?)', ['theirs', initialHash]);
    const ours = await openSession('ours');
    const theirs = await openSession('theirs');
    await moveBeat(ours, ids.key, ids.arrival, ids.discovery, 'a');
    const oursHash = await commitStory(ours, 'Move the key into discovery');
    const revisedText = 'A salt-stained brass key catches the light.';
    await updateText(theirs, ids.key, 'text', revisedText);
    const theirsHash = await commitStory(theirs, 'Revise the key beat');
    const source = await readStory(theirs);
    assert.equal((await startMerge(ours)).conflicts, 0);
    await finishMerge(ours, oursHash, theirsHash);
    const expected = structuredClone(initial);
    nodeById(expected, ids.arrival).fields.children = [{ ref: ids.boat }];
    nodeById(expected, ids.discovery).fields.children = [{ ref: ids.key }, { ref: ids.door }];
    nodeById(expected, ids.key).fields.text = revisedText;
    const merged = await readStory(ours, await headHash(ours));
    assert.deepEqual(merged, expected);
    assert.deepEqual(childrenOf(merged, ids.arrival), [ids.boat]);
    assert.deepEqual(childrenOf(merged, ids.discovery), [ids.key, ids.door]);
    assert.deepEqual(await readStory(theirs), source);
    assert.equal(await headHash(theirs), theirsHash);
    assert.deepEqual(await readStory(db), initial);
    assert.equal(await headHash(db), initialHash);
  });
});
