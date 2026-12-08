import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTwoFilesPatch } from 'diff';
import type { RowDataPacket } from 'mysql2/promise';
import { withDolt } from '../dolt-story-tree/runtime.ts';
import { commitStory } from '../dolt-story-tree/story.ts';
import { copyItem, edit, moveItem, setText } from './edit.ts';
import { ids, seedStory } from './fixture.ts';
import { canonicalJson } from './model.ts';
import { hydrate, persist } from './store.ts';

try {
  const directory = await mkdtemp(join(tmpdir(), 'cold-open-immer-'));
  console.log(`Preserved hydration spike database and server log: ${directory}`);
  await withDolt(directory, async (db) => {
    await db.query('CREATE DATABASE hydration');
    await db.query('USE hydration');
    await seedStory(db);
    const base = await hydrate(db);
    const children = base.state.nodes[ids.arrival]?.fields.children;
    assert(children?.type === 'list');
    const key = children.items[1];
    assert(key);
    const next = edit(base, (draft) => {
      setText(draft, ids.arrival, 'title', 'Arrival in the Fog');
      setText(draft, ids.key, 'text', "A brass key glints. 'Not mine,' Maya says.");
      moveItem(draft, key.itemId, ids.arrival, 'children', ids.discovery, 'children', 0);
      copyItem(draft, key.itemId, ids.discovery, 'children', ids.discovery, 'children', 2);
    });
    const before = canonicalJson(base.state);
    const after = canonicalJson(next.state);
    console.log('BEFORE JSON\n' + before);
    console.log('AFTER JSON\n' + after);
    console.log('JSON TEXT DIFF\n' + createTwoFilesPatch('before.json', 'after.json', before, after));
    console.log('IMMER PATCHES\n' + canonicalJson(next.patches));
    console.log('INVERSE PATCHES\n' + canonicalJson(next.inversePatches));
    const saved = await persist(db, base, next.state);
    console.log('SQL ROW CHANGES\n' + canonicalJson(saved.changes));
    assert.deepEqual(saved.changes.nodes, []);
    assert.equal(saved.changes.entries.length, 4, 'Two value edits, one move, and one copy change four rows.');
    assert.deepEqual(saved.snapshot.state, next.state);
    assert.deepEqual(await hydrate(db), saved.snapshot);
    assert.equal(saved.snapshot.head, base.head, 'Persistence must not make a versioned commit.');
    const move = saved.changes.entries.find((change) =>
      change.op === 'update' && change.after.entry_id === key.itemId,
    );
    assert(move?.op === 'update');
    assert.equal(move.before.entry_id, move.after.entry_id);
    assert.equal(move.after.node_id, ids.discovery);
    assert.equal(saved.changes.entries.filter((change) => change.op === 'insert').length, 1);
    const revision = await commitStory(db, 'Hydrate, edit with Immer, and persist the story');
    const committed = await hydrate(db);
    assert.equal(committed.head, revision);
    assert.deepEqual(committed.state, next.state);
    assert.deepEqual(committed.storage, saved.snapshot.storage);
    const [diff] = await db.query<(RowDataPacket & { diff_type: string; entry_id: string })[]>(
      `SELECT diff_type, to_entry_id AS entry_id FROM DOLT_DIFF(?, ?, 'entry')
       ORDER BY diff_type, to_entry_id`,
      [base.head, revision],
    );
    assert.deepEqual(diff.map((row) => row.diff_type).sort(), ['added', 'modified', 'modified', 'modified']);
    assert.equal(diff.find((row) => row.entry_id === key.itemId)?.diff_type, 'modified');
    console.log('DOLT COMMIT DIFF (the moved occurrence is modified, not removed/added)');
    console.table(diff);
    console.log(`Initial revision: ${base.head}`);
    console.log(`Edited revision: ${revision}`);
    console.log('All assertions passed: lossless hydration, Immer edits, stable entry ids, atomic persistence, and reload.');
  });
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
