import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { generateNKeysBetween } from 'fractional-indexing';
import { freeze } from 'immer';
import type { Immutable } from 'immer';
import type { Connection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { canonicalJson, stateFromRows, validateState } from './model.ts';
import type { EntryRow, Image, NodeRow, Snapshot, StoryState, Value } from './model.ts';

interface Binding {
  database: string;
  branch: string;
  head: string;
}

export class StaleSnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StaleSnapshotError';
  }
}

export type RowChange<T> =
  | { op: 'insert'; after: T }
  | { op: 'update'; before: T; after: T }
  | { op: 'delete'; before: T };

export interface Changes {
  nodes: RowChange<NodeRow>[];
  entries: RowChange<EntryRow>[];
}

async function binding(db: Connection): Promise<Binding> {
  const [rows] = await db.query<(RowDataPacket & Binding)[]>(
    'SELECT DATABASE() AS `database`, ACTIVE_BRANCH() AS branch, DOLT_HASHOF(?) AS head', ['HEAD'],
  );
  const row = rows[0];
  assert(row?.database && row.branch && row.head, 'Select a writable Dolt branch first.');
  const database = row.database.split('/')[0];
  assert(database);
  return { database, branch: row.branch, head: row.head };
}

async function locked<T>(db: Connection, run: () => Promise<T>): Promise<T> {
  const current = await binding(db);
  const name = createHash('sha256').update(JSON.stringify([current.database, current.branch])).digest('hex');
  const [locks] = await db.query<(RowDataPacket & { acquired: number | null })[]>(
    'SELECT GET_LOCK(?, 5) AS acquired', [name],
  );
  assert.equal(locks[0]?.acquired, 1, 'Could not acquire the branch editing lock.');
  let failure: unknown;
  try {
    return await run();
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    try {
      const [locks] = await db.query<(RowDataPacket & { released: number | null })[]>(
        'SELECT RELEASE_LOCK(?) AS released', [name],
      );
      assert.equal(locks[0]?.released, 1, 'Could not release the branch editing lock.');
    } catch (error) {
      if (failure !== undefined) throw new AggregateError([failure, error], 'Edit and lock release failed.');
      throw error;
    }
  }
}

async function transaction<T>(db: Connection, run: () => Promise<T>): Promise<T> {
  await db.beginTransaction();
  try {
    const result = await run();
    await db.commit();
    return result;
  } catch (error) {
    try {
      await db.rollback();
    } catch (rollbackError) {
      throw new AggregateError([error, rollbackError], 'Edit and rollback failed.');
    }
    throw error;
  }
}

async function readImage(db: Connection): Promise<Image> {
  const [nodes] = await db.query<(NodeRow & RowDataPacket)[]>('SELECT id, kind FROM node ORDER BY id');
  const [entries] = await db.query<(EntryRow & RowDataPacket)[]>(
    `SELECT entry_id, node_id, field_key, pos, type, text_value, ref_id
     FROM entry ORDER BY entry_id`,
  );
  return { nodes: nodes.map((row) => ({ ...row })), entries: entries.map((row) => ({ ...row })) };
}

function snapshot(current: Binding, image: Image): Snapshot {
  return freeze({ ...current, storage: image, state: stateFromRows(image) }, true);
}

export async function hydrate(db: Connection): Promise<Snapshot> {
  return locked(db, () => transaction(db, async () => snapshot(await binding(db), await readImage(db))));
}

function listPositions(
  nodeId: string, key: string, itemIds: readonly string[], before: ReadonlyMap<string, Immutable<EntryRow>>,
): string[] {
  const candidates = itemIds.flatMap((id, index) => {
    const row = before.get(id);
    return row && row.node_id === nodeId && row.field_key === key && row.pos !== ''
      ? [{ index, pos: row.pos, length: 1, previous: -1 }] : [];
  });
  let best = -1;
  for (let i = 0; i < candidates.length; i++) {
    const current = candidates[i];
    assert(current);
    for (let j = 0; j < i; j++) {
      const prior = candidates[j];
      assert(prior);
      if (prior.pos < current.pos && prior.length + 1 > current.length) {
        current.length = prior.length + 1;
        current.previous = j;
      }
    }
    if (best === -1 || current.length > (candidates[best]?.length ?? 0)) best = i;
  }
  const anchors = new Map<number, string>();
  while (best !== -1) {
    const candidate = candidates[best];
    assert(candidate);
    anchors.set(candidate.index, candidate.pos);
    best = candidate.previous;
  }
  const positions: string[] = [];
  let start = 0;
  let left: string | null = null;
  for (let end = 0; end <= itemIds.length; end++) {
    const right = anchors.get(end) ?? null;
    if (right === null && end < itemIds.length) continue;
    positions.push(...generateNKeysBetween(left, right, end - start));
    if (right !== null) positions.push(right);
    left = right;
    start = end + 1;
  }
  assert(positions.every((pos) => pos.length > 0 && pos.length <= 64), 'Position key exceeds schema limits.');
  return positions;
}

function nextImage(base: Snapshot, state: Immutable<StoryState>): Image {
  validateState(state);
  assert.equal(state.rootId, base.state.rootId, 'The project root identity cannot change.');
  const before = new Map(base.storage.entries.map((row) => [row.entry_id, row]));
  const headers = new Map(
    base.storage.entries.filter((row) => row.pos === '')
      .map((row) => [JSON.stringify([row.node_id, row.field_key]), row.entry_id]),
  );
  const entries: EntryRow[] = [];
  const used = new Set<string>();
  const add = (
    id: string, owner: string, key: string, pos: string, value: Immutable<Value> | { type: 'list' },
  ) => {
    assert(!used.has(id), 'An entry id cannot be used for both a field and a list item.');
    used.add(id);
    entries.push({
      entry_id: id, node_id: owner, field_key: key, pos, type: value.type,
      text_value: value.type === 'string' || value.type === 'text' ? value.value : null,
      ref_id: value.type === 'ref' ? value.nodeId : null,
    });
  };
  for (const [id, node] of Object.entries(state.nodes)) {
    for (const [key, field] of Object.entries(node.fields)) {
      const headerId = headers.get(JSON.stringify([id, key])) ?? randomUUID();
      add(headerId, id, key, '', field);
      if (field.type !== 'list') continue;
      const positions = listPositions(id, key, field.items.map((item) => item.itemId), before);
      field.items.forEach((item, index) => {
        const old = before.get(item.itemId);
        assert(!old || old.pos !== '', 'Cannot repurpose a scalar/header entry id as a list item.');
        const position = positions[index];
        assert(position !== undefined);
        add(item.itemId, id, key, position, item.value);
      });
    }
  }
  return {
    nodes: Object.entries(state.nodes).map(([id, node]) => ({ id, kind: node.kind }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    entries: entries.sort((a, b) => a.entry_id.localeCompare(b.entry_id)),
  };
}

function changes<T>(before: readonly T[], after: readonly T[], id: (row: T) => string): RowChange<T>[] {
  const old = new Map(before.map((row) => [id(row), row]));
  const current = new Map(after.map((row) => [id(row), row]));
  const result: RowChange<T>[] = [];
  for (const row of before) {
    if (!current.has(id(row))) result.push({ op: 'delete', before: row });
  }
  for (const row of after) {
    const prior = old.get(id(row));
    if (!prior) result.push({ op: 'insert', after: row });
    else if (!isDeepStrictEqual(prior, row)) result.push({ op: 'update', before: prior, after: row });
  }
  return result;
}

async function affected(db: Connection, sql: string, values: unknown[]): Promise<void> {
  const [result] = await db.query<ResultSetHeader>(sql, values);
  assert.equal(result.affectedRows, 1, 'Expected exactly one affected row.');
}

async function apply(db: Connection, plan: Changes): Promise<void> {
  for (const change of plan.entries) {
    if (change.op === 'delete') {
      await affected(db, 'DELETE FROM entry WHERE entry_id = ?', [change.before.entry_id]);
    }
  }
  for (const change of plan.nodes) {
    if (change.op === 'insert') {
      await affected(db, 'INSERT INTO node (id, kind) VALUES (?, ?)', [change.after.id, change.after.kind]);
    } else if (change.op === 'update') {
      await affected(db, 'UPDATE node SET kind = ? WHERE id = ?', [change.after.kind, change.after.id]);
    }
  }
  // Release all changing locations before claiming their final, possibly swapped, locations.
  for (const change of plan.entries) {
    if (change.op === 'update' && (
      change.before.node_id !== change.after.node_id
      || change.before.field_key !== change.after.field_key || change.before.pos !== change.after.pos
    )) {
      await affected(db, 'UPDATE entry SET field_key = ? WHERE entry_id = ?', [
        `$pending-${change.after.entry_id}`, change.after.entry_id,
      ]);
    }
  }
  for (const change of plan.entries) {
    if (change.op === 'delete') continue;
    const row = change.after;
    if (change.op === 'insert') {
      await affected(db,
        `INSERT INTO entry (entry_id, node_id, field_key, pos, type, text_value, ref_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [row.entry_id, row.node_id, row.field_key, row.pos, row.type, row.text_value, row.ref_id]);
    } else {
      await affected(db,
        `UPDATE entry SET node_id = ?, field_key = ?, pos = ?, type = ?, text_value = ?, ref_id = ?
         WHERE entry_id = ?`,
        [row.node_id, row.field_key, row.pos, row.type, row.text_value, row.ref_id, row.entry_id]);
    }
  }
  for (const change of plan.nodes) {
    if (change.op === 'delete') await affected(db, 'DELETE FROM node WHERE id = ?', [change.before.id]);
  }
}

export async function persist(
  db: Connection, base: Snapshot, state: Immutable<StoryState>,
): Promise<{ snapshot: Snapshot; changes: Changes }> {
  const image = nextImage(base, state);
  const plan: Changes = {
    nodes: changes<NodeRow>(base.storage.nodes, image.nodes, (row) => row.id),
    entries: changes<EntryRow>(base.storage.entries, image.entries, (row) => row.entry_id),
  };
  return locked(db, () => transaction(db, async () => {
    const current = await binding(db);
    const stored = await readImage(db);
    if (current.database !== base.database || current.branch !== base.branch
      || current.head !== base.head || !isDeepStrictEqual(stored, base.storage)) {
      throw new StaleSnapshotError('The branch no longer matches the hydrated snapshot; reload before editing.');
    }
    await apply(db, plan);
    const reloaded = await readImage(db);
    assert.deepEqual(reloaded, image, 'Persisted rows must match the planned rows.');
    const result = snapshot(current, reloaded);
    assert.deepEqual(result.state, state, 'Reloaded state must equal the intended state.');
    return { snapshot: result, changes: plan };
  }));
}
