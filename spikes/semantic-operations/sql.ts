import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Connection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { headHash } from '../dolt-story-tree/story.ts';
import type { EntryRow, Image, NodeRow } from '../hydrate-immer-persist/model.ts';

export interface Route {
  database: string;
  branch: string;
}

export class EditError extends Error {
  readonly code: 'branch' | 'stale' | 'owner' | 'turn' | 'diverged';

  constructor(code: EditError['code'], message: string) {
    super(message);
    this.name = 'EditError';
    this.code = code;
  }
}

export async function checkRoute(db: Connection, route: Route): Promise<string> {
  const [rows] = await db.query<(RowDataPacket & { name: string | null; branch: string | null })[]>(
    'SELECT DATABASE() AS name, ACTIVE_BRANCH() AS branch',
  );
  const current = rows[0];
  if (current?.name?.split('/')[0] !== route.database || current.branch !== route.branch) {
    throw new EditError('branch', 'Connection does not target the requested database and branch.');
  }
  return headHash(db);
}

export async function locked<T>(db: Connection, route: Route, run: () => Promise<T>): Promise<T> {
  await checkRoute(db, route);
  const name = createHash('sha256')
    .update(JSON.stringify(['semantic-operations', route.database, route.branch])).digest('hex');
  const [rows] = await db.query<(RowDataPacket & { acquired: number | null })[]>(
    'SELECT GET_LOCK(?, 5) AS acquired', [name],
  );
  assert.equal(rows[0]?.acquired, 1, 'Could not acquire the semantic editing lock.');
  let failure: unknown;
  try {
    await checkRoute(db, route);
    return await run();
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    try {
      const [rows] = await db.query<(RowDataPacket & { released: number | null })[]>(
        'SELECT RELEASE_LOCK(?) AS released', [name],
      );
      assert.equal(rows[0]?.released, 1, 'Could not release the semantic editing lock.');
    } catch (error) {
      if (failure !== undefined) throw new AggregateError([failure, error], 'Edit and lock release failed.');
      throw error;
    }
  }
}

export async function transaction<T>(db: Connection, run: () => Promise<T>): Promise<T> {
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

export async function affected(db: Connection, sql: string, values: unknown[]): Promise<void> {
  const [result] = await db.query<ResultSetHeader>(sql, values);
  assert.equal(result.affectedRows, 1, 'Expected exactly one affected row.');
}

export async function readImage(db: Connection): Promise<Image> {
  const [nodes] = await db.query<(RowDataPacket & NodeRow)[]>('SELECT id, kind FROM node ORDER BY id');
  const [entries] = await db.query<(RowDataPacket & EntryRow)[]>(
    'SELECT entry_id, node_id, field_key, pos, type, text_value, ref_id FROM entry ORDER BY entry_id',
  );
  return { nodes: nodes.map((row) => ({ ...row })), entries: entries.map((row) => ({ ...row })) };
}
