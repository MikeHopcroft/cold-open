import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { generateKeyBetween } from 'fractional-indexing';
import type { Connection, RowDataPacket } from 'mysql2/promise';
import { validateId } from '../hydrate-immer-persist/model.ts';
import type { EntryRow, Value } from '../hydrate-immer-persist/model.ts';
import { affected } from './sql.ts';

export interface FieldLocation {
  nodeId: string;
  key: string;
}

export interface Destination extends FieldLocation {
  beforeItemId: string | null;
}

export type Operation =
  | { op: 'createNode'; id: string; kind: string }
  | { op: 'setField'; field: FieldLocation; value: Value; entryId?: string }
  | { op: 'createList'; field: FieldLocation; entryId?: string }
  | { op: 'renameField'; field: FieldLocation; newKey: string }
  | { op: 'insertItem'; destination: Destination; value: Value; itemId?: string }
  | { op: 'moveItem'; itemId: string; destination: Destination }
  | { op: 'copyItem'; itemId: string; destination: Destination; newItemId?: string }
  | { op: 'removeItem'; itemId: string }
  | { op: 'removeField'; field: FieldLocation }
  | { op: 'deleteNode'; nodeId: string };

export interface Created {
  operation: number;
  kind: 'node' | 'entry';
  id: string;
}

function key(value: string): void {
  assert([...value].length > 0 && [...value].length <= 128 && !value.startsWith('$'), 'Invalid field key.');
}

async function node(db: Connection, id: string): Promise<string> {
  validateId(id);
  const [rows] = await db.query<(RowDataPacket & { kind: string })[]>('SELECT kind FROM node WHERE id = ?', [id]);
  assert(rows[0], `Node does not exist: ${id}`);
  return rows[0].kind;
}

async function field(db: Connection, location: FieldLocation): Promise<EntryRow | undefined> {
  key(location.key);
  await node(db, location.nodeId);
  const [rows] = await db.query<(RowDataPacket & EntryRow)[]>(
    "SELECT * FROM entry WHERE node_id = ? AND field_key = ? AND pos = ''",
    [location.nodeId, location.key],
  );
  return rows[0];
}

async function item(db: Connection, id: string): Promise<EntryRow> {
  validateId(id);
  const [rows] = await db.query<(RowDataPacket & EntryRow)[]>('SELECT * FROM entry WHERE entry_id = ?', [id]);
  const row = rows[0];
  assert(row && row.pos !== '' && row.type !== 'list', 'Expected an existing list occurrence.');
  return row;
}

function payload(value: Value): [string, string | null, string | null] {
  if (value.type === 'ref') {
    validateId(value.nodeId);
    return [value.type, null, value.nodeId];
  }
  assert(value.type === 'string' || value.type === 'text', 'Unsupported value type.');
  assert.equal(typeof value.value, 'string', 'Expected a string payload.');
  return [value.type, value.value, null];
}

async function insert(
  db: Connection, id: string, location: FieldLocation, pos: string, value: Value | { type: 'list' },
): Promise<void> {
  validateId(id);
  const data = value.type === 'list' ? ['list', null, null] : payload(value);
  await affected(db,
    `INSERT INTO entry (entry_id, node_id, field_key, pos, type, text_value, ref_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, location.nodeId, location.key, pos, ...data]);
}

async function position(db: Connection, destination: Destination, movingId = ''): Promise<string> {
  const header = await field(db, destination);
  assert.equal(header?.type, 'list', 'Destination must be an existing list.');
  assert(destination.beforeItemId !== movingId, 'An occurrence cannot be its own insertion anchor.');
  let right: string | null = null;
  if (destination.beforeItemId !== null) {
    const anchor = await item(db, destination.beforeItemId);
    assert(anchor.node_id === destination.nodeId && anchor.field_key === destination.key,
      'Insertion anchor does not belong to the destination list.');
    right = anchor.pos;
  }
  const [rows] = await db.query<(RowDataPacket & { pos: string })[]>(
    `SELECT pos FROM entry WHERE node_id = ? AND field_key = ? AND pos <> ''
     AND entry_id <> ? ${right === null ? '' : 'AND pos < ?'} ORDER BY pos DESC LIMIT 1`,
    right === null
      ? [destination.nodeId, destination.key, movingId]
      : [destination.nodeId, destination.key, movingId, right],
  );
  const result = generateKeyBetween(rows[0]?.pos ?? null, right);
  assert(result.length <= 64, 'Position key exceeds schema limits; rebalancing is not implemented.');
  return result;
}

export async function execute(db: Connection, operation: Operation): Promise<Omit<Created, 'operation'> | undefined> {
  switch (operation.op) {
    case 'createNode': {
      validateId(operation.id);
      assert(operation.kind.length > 0 && operation.kind.length <= 32 && !operation.kind.startsWith('$'),
        'Expected a non-system node kind.');
      await affected(db, 'INSERT INTO node (id, kind) VALUES (?, ?)', [operation.id, operation.kind]);
      return { kind: 'node', id: operation.id };
    }
    case 'setField': {
      const existing = await field(db, operation.field);
      const data = payload(operation.value);
      if (existing) {
        assert.equal(existing.type, operation.value.type, 'Remove the field before changing its type.');
        assert(operation.entryId === undefined || operation.entryId === existing.entry_id,
          'Cannot replace an existing field identity.');
        await affected(db, 'UPDATE entry SET type = ?, text_value = ?, ref_id = ? WHERE entry_id = ?',
          [...data, existing.entry_id]);
        return;
      }
      const id = operation.entryId ?? randomUUID();
      await insert(db, id, operation.field, '', operation.value);
      return { kind: 'entry', id };
    }
    case 'createList': {
      assert(!await field(db, operation.field), 'Field already exists.');
      const id = operation.entryId ?? randomUUID();
      await insert(db, id, operation.field, '', { type: 'list' });
      return { kind: 'entry', id };
    }
    case 'renameField': {
      assert(await field(db, operation.field), 'Field does not exist.');
      key(operation.newKey);
      if (operation.newKey === operation.field.key) return;
      assert(!await field(db, { ...operation.field, key: operation.newKey }), 'Destination field already exists.');
      await db.query('UPDATE entry SET field_key = ? WHERE node_id = ? AND field_key = ?',
        [operation.newKey, operation.field.nodeId, operation.field.key]);
      return;
    }
    case 'insertItem': {
      const pos = await position(db, operation.destination);
      const id = operation.itemId ?? randomUUID();
      await insert(db, id, operation.destination, pos, operation.value);
      return { kind: 'entry', id };
    }
    case 'moveItem': {
      await item(db, operation.itemId);
      const pos = await position(db, operation.destination, operation.itemId);
      await affected(db, 'UPDATE entry SET node_id = ?, field_key = ?, pos = ? WHERE entry_id = ?',
        [operation.destination.nodeId, operation.destination.key, pos, operation.itemId]);
      return;
    }
    case 'copyItem': {
      const source = await item(db, operation.itemId);
      const pos = await position(db, operation.destination);
      const id = operation.newItemId ?? randomUUID();
      let value: Value;
      if (source.type === 'ref') {
        assert(source.ref_id !== null, 'Reference must have a target.');
        value = { type: 'ref', nodeId: source.ref_id };
      } else {
        assert(source.text_value !== null && (source.type === 'string' || source.type === 'text'),
          'Expected a scalar payload.');
        value = { type: source.type, value: source.text_value };
      }
      await insert(db, id, operation.destination, pos, value);
      return { kind: 'entry', id };
    }
    case 'removeItem': {
      await item(db, operation.itemId);
      await affected(db, 'DELETE FROM entry WHERE entry_id = ?', [operation.itemId]);
      return;
    }
    case 'removeField': {
      assert(await field(db, operation.field), 'Field does not exist.');
      await db.query('DELETE FROM entry WHERE node_id = ? AND field_key = ?',
        [operation.field.nodeId, operation.field.key]);
      return;
    }
    case 'deleteNode': {
      assert.notEqual(await node(db, operation.nodeId), '$project', 'Cannot delete the project root.');
      const [incoming] = await db.query<RowDataPacket[]>(
        'SELECT entry_id FROM entry WHERE ref_id = ? AND node_id <> ? LIMIT 1',
        [operation.nodeId, operation.nodeId],
      );
      assert.equal(incoming.length, 0, 'Remove incoming references before deleting a node.');
      await db.query('DELETE FROM entry WHERE node_id = ?', [operation.nodeId]);
      await affected(db, 'DELETE FROM node WHERE id = ?', [operation.nodeId]);
      return;
    }
    default: {
      const unsupported: never = operation;
      throw new Error(`Unsupported operation: ${JSON.stringify(unsupported)}`);
    }
  }
}

export async function validateGraph(db: Connection): Promise<void> {
  const [roots] = await db.query<RowDataPacket[]>("SELECT id FROM node WHERE kind = '$project'");
  assert.equal(roots.length, 1, 'Expected exactly one project root.');
  const [invalid] = await db.query<RowDataPacket[]>(
    `SELECT e.entry_id FROM entry e
     LEFT JOIN node owner ON owner.id = e.node_id
     LEFT JOIN node target ON target.id = e.ref_id
     LEFT JOIN entry header ON header.node_id = e.node_id AND header.field_key = e.field_key AND header.pos = ''
     WHERE owner.id IS NULL OR (e.type = 'ref' AND target.id IS NULL)
       OR (e.pos <> '' AND (header.type IS NULL OR header.type <> 'list' OR e.type = 'list'))
       OR (e.field_key = 'children' AND
         ((e.pos = '' AND e.type <> 'list') OR (e.pos <> '' AND e.type <> 'ref')))
     LIMIT 1`,
  );
  assert.equal(invalid.length, 0, 'Graph contains a dangling reference, invalid list, or invalid children field.');
  const [edges] = await db.query<(RowDataPacket & { node_id: string; ref_id: string })[]>(
    "SELECT node_id, ref_id FROM entry WHERE field_key = 'children' AND pos <> ''",
  );
  const children = new Map<string, string[]>();
  for (const edge of edges) {
    const list = children.get(edge.node_id) ?? [];
    list.push(edge.ref_id);
    children.set(edge.node_id, list);
  }
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string) => {
    assert(!visiting.has(id), 'Children must not contain a cycle.');
    if (visited.has(id)) return;
    visiting.add(id);
    for (const child of children.get(id) ?? []) visit(child);
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of children.keys()) visit(id);
}
