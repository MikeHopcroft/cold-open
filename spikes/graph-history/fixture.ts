import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Connection, RowDataPacket } from 'mysql2/promise';
import { withDolt } from '../dolt-story-tree/runtime.ts';
import { commitStory } from '../dolt-story-tree/story.ts';
import { ids, seedStory } from '../hydrate-immer-persist/fixture.ts';

export { ids };
export const extra = {
  wrapper: '20000000-0000-4000-8000-000000000001',
  transient: '20000000-0000-4000-8000-000000000002',
  shared: '30000000-0000-4000-8000-000000000001',
  repeated: '30000000-0000-4000-8000-000000000002',
  copy: '30000000-0000-4000-8000-000000000003',
  transientText: '30000000-0000-4000-8000-000000000004',
  transientRef: '30000000-0000-4000-8000-000000000005',
};
export interface Fixture {
  db: Connection;
  commits: Record<string, string>;
  boatText: string;
  boatOccurrence: string;
}

export async function seed(db: Connection): Promise<Fixture> {
  const commits: Record<string, string> = {};
  const save = async (name: string) => { commits[name] = await commitStory(db, name); };
  commits.seed = await seedStory(db);
  const [text] = await db.query<(RowDataPacket & { entry_id: string })[]>(
    "SELECT entry_id FROM entry WHERE node_id = ? AND field_key = 'text'", [ids.boat],
  );
  const [occurrences] = await db.query<(RowDataPacket & { entry_id: string })[]>(
    "SELECT entry_id FROM entry WHERE node_id = ? AND field_key = 'children' AND ref_id = ?",
    [ids.arrival, ids.boat],
  );
  const boatText = text[0]?.entry_id;
  const boatOccurrence = occurrences[0]?.entry_id;
  assert(boatText && boatOccurrence);
  await db.query('INSERT INTO node VALUES (?, ?)', [extra.wrapper, 'act']);
  await db.query("UPDATE entry SET node_id = ? WHERE node_id = ? AND field_key = 'children'",
    [extra.wrapper, ids.project]);
  await db.query(`INSERT INTO entry (entry_id, node_id, field_key, pos, type, ref_id) VALUES
    (?, ?, 'children', '', 'list', NULL), (?, ?, 'children', 'a0', 'ref', ?),
    (?, ?, 'children', 'a9', 'ref', ?)`,
  ['40000000-0000-4000-8000-000000000001', ids.project,
    '40000000-0000-4000-8000-000000000002', ids.project, extra.wrapper,
    extra.shared, ids.discovery, ids.key]);
  await save('shape');
  await db.query('UPDATE entry SET text_value = ? WHERE entry_id = ?',
    ['First line.\nSecond line.\nRepeated.\nRepeated.', boatText]);
  await save('edit');
  await db.query("UPDATE entry SET text_value = 'Unrelated.' WHERE node_id = ? AND field_key = 'text'", [ids.door]);
  await save('unrelated');
  await db.query("UPDATE entry SET field_key = 'prose' WHERE entry_id = ?", [boatText]);
  await save('rename');
  await db.query(`INSERT INTO entry (entry_id, node_id, field_key, pos, type, text_value)
    VALUES (?, ?, 'tags', 'a9', 'string', 'fog')`, [extra.repeated, ids.project]);
  await save('repeated');
  await db.query("UPDATE entry SET pos = 'a8' WHERE entry_id = ?", [boatOccurrence]);
  await save('reorder');
  await db.query('UPDATE entry SET node_id = ? WHERE entry_id = ?', [ids.discovery, boatOccurrence]);
  await save('leave');
  await db.query('UPDATE entry SET text_value = ? WHERE entry_id = ?',
    ['First line.\nChanged outside subtree.\nRepeated.', boatText]);
  await save('outside');
  await db.query('INSERT INTO node VALUES (?, ?)', [extra.transient, 'beat']);
  await db.query(`INSERT INTO entry (entry_id, node_id, field_key, pos, type, text_value, ref_id)
    VALUES (?, ?, 'text', '', 'text', 'Temporary.', NULL),
      (?, ?, 'children', 'a7', 'ref', NULL, ?)`,
  [extra.transientText, extra.transient, extra.transientRef, ids.arrival, extra.transient]);
  await save('create');
  await db.query(`INSERT INTO entry (entry_id, node_id, field_key, pos, type, ref_id)
    VALUES (?, ?, 'children', 'a6', 'ref', ?)`, [extra.copy, ids.arrival, ids.key]);
  await save('copy');
  await db.query('DELETE FROM entry WHERE entry_id = ?', [extra.transientText]);
  await save('remove');
  await db.query('DELETE FROM entry WHERE entry_id = ?', [extra.transientRef]);
  await db.query('DELETE FROM node WHERE id = ?', [extra.transient]);
  await save('delete');
  await db.query('UPDATE entry SET node_id = ? WHERE entry_id = ?', [ids.arrival, boatOccurrence]);
  await save('return');
  await db.query("UPDATE node SET kind = 'dialogue' WHERE id = ?", [ids.boat]);
  await save('kind');
  await db.query('UPDATE entry SET text_value = ? WHERE entry_id = ?',
    ['First line.\nChanged outside subtree.\nRepeated.\nLast line.', boatText]);
  await save('final');
  return { db, commits, boatText, boatOccurrence };
}

export async function withFixture(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'cold-open-history-test-'));
  try {
    await withDolt(directory, async (db) => {
      await db.query('CREATE DATABASE graph_history');
      await db.query('USE graph_history');
      await run(await seed(db));
    });
  } finally {
    await rm(directory, { recursive: true });
  }
}
