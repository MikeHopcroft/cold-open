import { generateNKeysBetween } from 'fractional-indexing';
import type { Connection } from 'mysql2/promise';
import { commitStory, ids } from '../dolt-story-tree/story.ts';
import type { EntryRow, NodeRow } from './model.ts';

export { ids };

export async function seedStory(db: Connection): Promise<string> {
  await db.query(`CREATE TABLE node (
    id CHAR(36) PRIMARY KEY,
    kind VARCHAR(32) NOT NULL
  )`);
  await db.query(`CREATE TABLE entry (
    entry_id CHAR(36) PRIMARY KEY,
    node_id CHAR(36) NOT NULL,
    field_key VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
    pos VARCHAR(64) COLLATE utf8mb4_bin NOT NULL DEFAULT '',
    type VARCHAR(8) NOT NULL,
    text_value LONGTEXT NULL,
    ref_id CHAR(36) NULL,
    UNIQUE KEY entry_location (node_id, field_key, pos),
    CHECK (
      (type IN ('string', 'text') AND text_value IS NOT NULL AND ref_id IS NULL) OR
      (type = 'ref' AND text_value IS NULL AND ref_id IS NOT NULL) OR
      (type = 'list' AND text_value IS NULL AND ref_id IS NULL AND pos = '')
    )
  )`);
  const nodes: NodeRow[] = [
    { id: ids.project, kind: '$project' },
    { id: ids.arrival, kind: 'scene' },
    { id: ids.discovery, kind: 'scene' },
    { id: ids.boat, kind: 'beat' },
    { id: ids.key, kind: 'beat' },
    { id: ids.door, kind: 'beat' },
  ];
  await db.query('INSERT INTO node (id, kind) VALUES ?', [nodes.map(({ id, kind }) => [id, kind])]);
  const rows: EntryRow[] = [];
  const add = (
    node_id: string, field_key: string, pos: string, type: EntryRow['type'],
    text_value: string | null = null, ref_id: string | null = null,
  ) => {
    rows.push({
      entry_id: `10000000-0000-4000-8000-${(rows.length + 1).toString(16).padStart(12, '0')}`,
      node_id, field_key, pos, type, text_value, ref_id,
    });
  };
  const references = (owner: string, key: string, targets: string[]) => {
    add(owner, key, '', 'list');
    const positions = generateNKeysBetween(null, null, targets.length);
    targets.forEach((target, index) => {
      const position = positions[index];
      if (position === undefined) throw new Error('Missing fixture position.');
      add(owner, key, position, 'ref', null, target);
    });
  };
  add(ids.project, 'title', '', 'string', 'The Salt House');
  add(ids.project, '_id', '', 'string', 'A user field, not node identity');
  references(ids.project, 'children', [ids.arrival, ids.discovery]);
  references(ids.project, 'notes', []);
  add(ids.arrival, 'title', '', 'string', 'Arrival');
  references(ids.arrival, 'children', [ids.boat, ids.key]);
  add(ids.arrival, 'related', '', 'ref', null, ids.key);
  add(ids.discovery, 'title', '', 'string', 'Discovery');
  references(ids.discovery, 'children', [ids.door]);
  add(ids.discovery, 'related', '', 'ref', null, ids.key);
  add(ids.boat, 'text', '', 'text', 'Maya steps off the boat into the fog.');
  add(ids.key, 'text', '', 'text', 'A brass key waits beneath the mat.');
  add(ids.door, 'text', '', 'text', 'The cellar door is already open.');
  add(ids.project, 'tags', '', 'list');
  generateNKeysBetween(null, null, 2).forEach((position) => {
    add(ids.project, 'tags', position, 'string', 'fog');
  });
  await db.query(
    'INSERT INTO entry (entry_id, node_id, field_key, pos, type, text_value, ref_id) VALUES ?',
    [rows.map((row) => [
      row.entry_id, row.node_id, row.field_key, row.pos, row.type, row.text_value, row.ref_id,
    ])],
  );
  return commitStory(db, 'Seed stable-entry story');
}
