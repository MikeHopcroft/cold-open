import assert from 'node:assert/strict';
import type { Connection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';

export interface Reference {
  ref: string;
}

export interface StoryNode {
  id: string;
  kind: string;
  fields: Record<string, string | Reference | Reference[]>;
}

interface NodeRow extends RowDataPacket {
  id: string;
  kind: string;
}

interface EntryRow extends RowDataPacket {
  node_id: string;
  field_key: string;
  pos: string;
  type: 'string' | 'text' | 'ref' | 'list';
  text_value: string | null;
  ref_id: string | null;
}

export const ids = {
  project: '00000000-0000-4000-8000-000000000001',
  arrival: '00000000-0000-4000-8000-000000000002',
  discovery: '00000000-0000-4000-8000-000000000003',
  boat: '00000000-0000-4000-8000-000000000004',
  key: '00000000-0000-4000-8000-000000000005',
  door: '00000000-0000-4000-8000-000000000006',
};

export async function headHash(db: Connection, revision = 'HEAD'): Promise<string> {
  const [rows] = await db.query<(RowDataPacket & { hash: string })[]>(
    'SELECT DOLT_HASHOF(?) AS hash', [revision],
  );
  assert(rows[0]);
  assert.match(rows[0].hash, /^[0-9a-v]{32}$/);
  return rows[0].hash;
}

export async function commitStory(db: Connection, message: string): Promise<string> {
  await db.query('CALL DOLT_ADD(?)', ['.']);
  await db.query('CALL DOLT_COMMIT(?, ?, ?, ?)', [
    '-m', message, '--author', 'Story spike <story-spike@example.invalid>',
  ]);
  return headHash(db);
}

export async function seedStory(db: Connection): Promise<void> {
  await db.query(`CREATE TABLE node (
    id CHAR(36) PRIMARY KEY,
    kind VARCHAR(32) NOT NULL
  )`);
  await db.query(`CREATE TABLE entry (
    node_id CHAR(36) NOT NULL,
    field_key VARCHAR(128) NOT NULL,
    pos VARCHAR(64) COLLATE utf8mb4_bin NOT NULL DEFAULT '',
    type VARCHAR(8) NOT NULL,
    text_value LONGTEXT NULL,
    ref_id CHAR(36) NULL,
    PRIMARY KEY (node_id, field_key, pos),
    CHECK (
      (type IN ('string', 'text') AND text_value IS NOT NULL AND ref_id IS NULL) OR
      (type = 'ref' AND text_value IS NULL AND ref_id IS NOT NULL) OR
      (type = 'list' AND text_value IS NULL AND ref_id IS NULL AND pos = '')
    )
  )`);
  const nodes = [
    [ids.project, '$project'],
    [ids.arrival, 'scene'],
    [ids.discovery, 'scene'],
    [ids.boat, 'beat'],
    [ids.key, 'beat'],
    [ids.door, 'beat'],
  ];
  await db.query('INSERT INTO node (id, kind) VALUES ?', [nodes]);
  const entries = [
    [ids.project, 'title', '', 'string', 'The Salt House', null],
    [ids.project, 'children', '', 'list', null, null],
    [ids.project, 'children', 'a', 'ref', null, ids.arrival],
    [ids.project, 'children', 'c', 'ref', null, ids.discovery],
    [ids.arrival, 'title', '', 'string', 'Arrival', null],
    [ids.arrival, 'children', '', 'list', null, null],
    [ids.arrival, 'children', 'a', 'ref', null, ids.boat],
    [ids.arrival, 'children', 'c', 'ref', null, ids.key],
    [ids.discovery, 'title', '', 'string', 'Discovery', null],
    [ids.discovery, 'children', '', 'list', null, null],
    [ids.discovery, 'children', 'c', 'ref', null, ids.door],
    [ids.boat, 'text', '', 'text', 'Maya steps off the boat into the fog.', null],
    [ids.key, 'text', '', 'text', 'A brass key waits beneath the mat.', null],
    [ids.door, 'text', '', 'text', 'The cellar door is already open.', null],
  ];
  await db.query(
    'INSERT INTO entry (node_id, field_key, pos, type, text_value, ref_id) VALUES ?',
    [entries],
  );
}

export async function readStory(db: Connection, revision?: string): Promise<StoryNode[]> {
  const asOf = revision === undefined ? '' : ' AS OF ?';
  const parameters = revision === undefined ? [] : [revision];
  const [nodes] = await db.query<NodeRow[]>(
    `SELECT id, kind FROM node${asOf} ORDER BY id`, parameters,
  );
  const [entries] = await db.query<EntryRow[]>(
    `SELECT node_id, field_key, pos, type, text_value, ref_id
     FROM entry${asOf} ORDER BY node_id, field_key, pos`, parameters,
  );
  const story = nodes.map(({ id, kind }): StoryNode => ({ id, kind, fields: {} }));
  const byId = new Map(story.map((node) => [node.id, node]));
  for (const entry of entries) {
    const node = byId.get(entry.node_id);
    assert(node, `Field owner ${entry.node_id} must exist.`);
    let value: string | Reference | Reference[];
    if (entry.type === 'list') {
      value = [];
    } else if (entry.type === 'ref') {
      assert(entry.ref_id !== null && byId.has(entry.ref_id), 'Reference target must exist.');
      value = { ref: entry.ref_id };
    } else {
      assert(entry.type === 'string' || entry.type === 'text', 'Unsupported field type.');
      assert(entry.text_value !== null, 'Text value must exist.');
      value = entry.text_value;
    }
    if (entry.pos === '') {
      node.fields[entry.field_key] = value;
    } else {
      const list = node.fields[entry.field_key];
      assert(Array.isArray(list), 'List items require a list header.');
      assert(typeof value === 'object' && !Array.isArray(value), 'Only reference lists are supported.');
      list.push(value);
    }
  }
  return story;
}

export function nodeById(story: StoryNode[], id: string): StoryNode {
  const node = story.find((candidate) => candidate.id === id);
  assert(node, `Node ${id} must exist.`);
  return node;
}

export function childrenOf(story: StoryNode[], id: string): string[] {
  const children = nodeById(story, id).fields.children;
  assert(Array.isArray(children), 'Expected a children list.');
  return children.map(({ ref }) => ref);
}

export async function updateText(
  db: Connection, nodeId: string, key: string, value: string,
): Promise<void> {
  const [result] = await db.query<ResultSetHeader>(
    `UPDATE entry SET text_value = ?
     WHERE node_id = ? AND field_key = ? AND pos = '' AND type IN ('string', 'text')`,
    [value, nodeId, key],
  );
  assert.equal(result.affectedRows, 1, 'Expected exactly one existing text field.');
}

export async function moveBeat(
  db: Connection, beatId: string, fromScene: string, toScene: string, position: string,
): Promise<void> {
  assert(position.length > 0 && position.length <= 64, 'Position must contain 1-64 characters.');
  assert.notEqual(fromScene, toScene, 'Move must be between different scenes.');
  await db.beginTransaction();
  try {
    const story = await readStory(db);
    assert.equal(nodeById(story, beatId).kind, 'beat');
    assert.equal(nodeById(story, fromScene).kind, 'scene');
    assert.equal(nodeById(story, toScene).kind, 'scene');
    assert(childrenOf(story, fromScene).includes(beatId), 'Source scene must contain the beat.');
    assert(!childrenOf(story, toScene).includes(beatId), 'Destination already contains the beat.');
    const [removed] = await db.query<ResultSetHeader>(
      `DELETE FROM entry
       WHERE node_id = ? AND field_key = 'children' AND type = 'ref' AND ref_id = ?`,
      [fromScene, beatId],
    );
    assert.equal(removed.affectedRows, 1);
    await db.query(
      `INSERT INTO entry (node_id, field_key, pos, type, ref_id)
       VALUES (?, 'children', ?, 'ref', ?)`,
      [toScene, position, beatId],
    );
    await db.commit();
  } catch (error) {
    await db.rollback();
    throw error;
  }
}
