import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RowDataPacket } from 'mysql2/promise';
import { withDolt } from '../dolt-story-tree/runtime.ts';
import { canonicalJson } from '../hydrate-immer-persist/model.ts';
import { ids, seed } from './fixture.ts';
import { Gateway, request } from './gateway.ts';
import type { Operation } from './operations.ts';

const directory = await mkdtemp(join(tmpdir(), 'cold-open-semantic-'));
const route = { database: 'semantic', branch: 'main' };
let savedHead = '';
console.log(`Preserved semantic spike database and server log: ${directory}`);

await withDolt(directory, async (db) => {
  await db.query('CREATE DATABASE semantic');
  await db.query('USE semantic');
  await seed(db);
  const gateway = new Gateway(db, route);
  const initial = await gateway.inspect();
  const turn = await gateway.open('author');
  const moved = initial.image.entries.find((entry) =>
    entry.node_id === ids.arrival && entry.field_key === 'children' && entry.ref_id === ids.key);
  assert(moved);
  const copyId = randomUUID();
  const operations: Operation[] = [
    { op: 'setField', field: { nodeId: ids.arrival, key: 'title' }, value: { type: 'string', value: 'Arrival in the Fog' } },
    { op: 'setField', field: { nodeId: ids.key, key: 'text' }, value: { type: 'text', value: 'A salt-stained key catches the light.' } },
    { op: 'moveItem', itemId: moved.entry_id, destination: { nodeId: ids.discovery, key: 'children', beforeItemId: null } },
    { op: 'copyItem', itemId: moved.entry_id, destination: { nodeId: ids.arrival, key: 'children', beforeItemId: null }, newItemId: copyId },
  ];
  console.log('SEMANTIC BATCH');
  console.table(operations.map((operation, index) => ({ index, operation: operation.op, detail: JSON.stringify(operation) })));
  const edited = await gateway.apply(request(turn), operations);
  const after = await gateway.inspect();
  assert.deepEqual(after.image.nodes, initial.image.nodes);
  assert.equal(after.image.entries.find((entry) => entry.entry_id === moved.entry_id)?.node_id, ids.discovery);
  assert.equal(after.image.entries.find((entry) => entry.entry_id === copyId)?.ref_id, ids.key);
  console.log('RESULTING STORY');
  console.log(canonicalJson(after.state));
  const saved = await gateway.save(request(edited.turn), 'Move and copy the clue through semantic operations');
  assert.equal(saved.turn.status, 'saved');
  savedHead = saved.head;
  const [diff] = await db.query<(RowDataPacket & { diff_type: string; to_entry_id: string })[]>(
    "SELECT diff_type, to_entry_id FROM DOLT_DIFF(?, ?, 'entry') ORDER BY diff_type, to_entry_id",
    [initial.head, saved.head],
  );
  assert.deepEqual(diff.map((entry) => entry.diff_type).sort(), ['added', 'modified', 'modified', 'modified']);
  assert.equal(diff.find((entry) => entry.to_entry_id === moved.entry_id)?.diff_type, 'modified');
  console.log('DOLT ENTRY DIFF (the same commit also includes the edit_turn metadata table)');
  console.table(diff);
  console.log(`Initial revision: ${initial.head}`);
  console.log(`Saved revision: ${saved.head}`);
});

await withDolt(directory, async (db) => {
  await db.query('USE semantic');
  const reloaded = await new Gateway(db, route).inspect();
  assert.equal(reloaded.head, savedHead);
  assert.equal(reloaded.turn?.status, 'saved');
  assert.deepEqual(reloaded.state.nodes[ids.arrival]?.fields.title, { type: 'string', value: 'Arrival in the Fog' });
  const [status] = await db.query<RowDataPacket[]>('SELECT * FROM dolt_status');
  assert.deepEqual(status, []);
  console.log('All assertions passed: semantic edits, stable identities, exact row diffs, clean save, and restart.');
});
