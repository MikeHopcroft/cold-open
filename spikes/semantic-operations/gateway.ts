import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Connection, RowDataPacket } from 'mysql2/promise';
import { commitStory } from '../dolt-story-tree/story.ts';
import { stateFromRows } from '../hydrate-immer-persist/model.ts';
import { execute, validateGraph } from './operations.ts';
import type { Created, Operation } from './operations.ts';
import { affected, checkRoute, EditError, locked, readImage, transaction } from './sql.ts';
import type { Route } from './sql.ts';

interface TurnRow {
  turn_id: string;
  database_name: string;
  branch_name: string;
  owner: string;
  version: string;
  status: 'open' | 'sealed' | 'abandoned';
  base_head: string;
  save_parent: string | null;
  save_message: string | null;
}

export interface Turn extends Route {
  turnId: string;
  owner: string;
  version: string;
  status: 'open' | 'saving' | 'saved' | 'abandoned';
  baseHead: string;
}

export interface Request extends Route {
  turnId: string;
  actor: string;
  version: string;
}

export function request(turn: Turn, actor = turn.owner): Request {
  return {
    database: turn.database, branch: turn.branch, turnId: turn.turnId, actor, version: turn.version,
  };
}

function owner(value: string): void {
  assert(value.trim().length > 0 && [...value].length <= 128, 'Expected a nonempty owner of at most 128 characters.');
}

export class Gateway {
  readonly #db: Connection;
  readonly #route: Route;

  constructor(db: Connection, route: Route) {
    this.#db = db;
    this.#route = { ...route };
  }

  async #row(): Promise<TurnRow | undefined> {
    const [rows] = await this.#db.query<(RowDataPacket & TurnRow)[]>('SELECT * FROM edit_turn WHERE singleton = 1');
    return rows[0];
  }

  async #committed(row: TurnRow): Promise<boolean> {
    // The seal exists in SQL before saving; its presence in HEAD proves the Dolt commit completed.
    const [rows] = await this.#db.query<(RowDataPacket & TurnRow)[]>(
      "SELECT * FROM edit_turn AS OF 'HEAD' WHERE singleton = 1",
    );
    const committed = rows[0];
    return committed?.turn_id === row.turn_id && committed.version === row.version && committed.status === 'sealed';
  }

  async #turn(row: TurnRow): Promise<Turn> {
    return {
      database: row.database_name, branch: row.branch_name,
      turnId: row.turn_id, owner: row.owner, version: row.version, baseHead: row.base_head,
      status: row.status === 'sealed' ? await this.#committed(row) ? 'saved' : 'saving' : row.status,
    };
  }

  async #authorize(expected: Request, status: 'open' | 'sealed'): Promise<TurnRow> {
    if (expected.database !== this.#route.database || expected.branch !== this.#route.branch) {
      throw new EditError('branch', 'Request belongs to a different database or branch.');
    }
    const row = await this.#row();
    if (!row || row.turn_id !== expected.turnId) throw new EditError('turn', 'Requested turn is not current.');
    if (row.database_name !== this.#route.database || row.branch_name !== this.#route.branch) {
      throw new EditError('branch', 'An inherited turn cannot be edited on another database or branch.');
    }
    if (row.owner !== expected.actor) throw new EditError('owner', 'Caller does not own this turn.');
    if (row.version !== expected.version) throw new EditError('stale', 'Turn state changed; read it before editing again.');
    if (row.status !== status) throw new EditError('turn', `Turn is not ${status}.`);
    const head = await checkRoute(this.#db, this.#route);
    if (status === 'open' && head !== row.base_head) {
      throw new EditError('diverged', 'HEAD changed outside the open turn protocol.');
    }
    return row;
  }

  async inspect() {
    return locked(this.#db, this.#route, () => transaction(this.#db, async () => {
      const row = await this.#row();
      const image = await readImage(this.#db);
      return {
        head: await checkRoute(this.#db, this.#route), turn: row ? await this.#turn(row) : null,
        image, state: stateFromRows(image),
      };
    }));
  }

  async open(actor: string): Promise<Turn> {
    owner(actor);
    return locked(this.#db, this.#route, () => transaction(this.#db, async () => {
      const previous = await this.#row();
      if (previous && ['open', 'saving'].includes((await this.#turn(previous)).status)) {
        throw new EditError('turn', 'Save or abandon the open turn, or finish its pending save, before opening another.');
      }
      const head = await checkRoute(this.#db, this.#route);
      const row: TurnRow = {
        turn_id: randomUUID(), database_name: this.#route.database, branch_name: this.#route.branch,
        owner: actor, version: randomUUID(), status: 'open',
        base_head: head, save_parent: null, save_message: null,
      };
      await this.#db.query(
        `REPLACE INTO edit_turn
         (singleton, turn_id, database_name, branch_name, owner, version, status, base_head, save_parent, save_message)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [row.turn_id, row.database_name, row.branch_name, row.owner, row.version,
          row.status, row.base_head, row.save_parent, row.save_message],
      );
      return this.#turn(row);
    }));
  }

  async apply(expected: Request, operations: readonly Operation[]): Promise<{ turn: Turn; created: Created[] }> {
    assert(operations.length > 0, 'An operation batch must not be empty.');
    return locked(this.#db, this.#route, () => transaction(this.#db, async () => {
      const row = await this.#authorize(expected, 'open');
      const created: Created[] = [];
      for (const [index, operation] of operations.entries()) {
        const result = await execute(this.#db, operation);
        if (result) created.push({ operation: index, ...result });
      }
      await validateGraph(this.#db);
      row.version = randomUUID();
      await affected(this.#db, 'UPDATE edit_turn SET version = ? WHERE singleton = 1', [row.version]);
      return { turn: await this.#turn(row), created };
    }));
  }

  async handoff(expected: Request, nextOwner: string): Promise<Turn> {
    owner(nextOwner);
    return locked(this.#db, this.#route, () => transaction(this.#db, async () => {
      const row = await this.#authorize(expected, 'open');
      row.owner = nextOwner;
      row.version = randomUUID();
      await affected(this.#db, 'UPDATE edit_turn SET owner = ?, version = ? WHERE singleton = 1',
        [row.owner, row.version]);
      return this.#turn(row);
    }));
  }

  async #seal(expected: Request, message: string): Promise<Turn> {
    assert(message.trim().length > 0, 'A save needs a commit message.');
    return transaction(this.#db, async () => {
      const row = await this.#authorize(expected, 'open');
      await validateGraph(this.#db);
      row.status = 'sealed';
      row.version = randomUUID();
      row.save_parent = await checkRoute(this.#db, this.#route);
      row.save_message = message;
      await affected(this.#db,
        `UPDATE edit_turn SET status = ?, version = ?, save_parent = ?, save_message = ? WHERE singleton = 1`,
        [row.status, row.version, row.save_parent, row.save_message]);
      return this.#turn(row);
    });
  }

  async #finish(expected: Request): Promise<{ turn: Turn; head: string }> {
    const row = await transaction(this.#db, () => this.#authorize(expected, 'sealed'));
    if (!await this.#committed(row)) {
      if (await checkRoute(this.#db, this.#route) !== row.save_parent) {
        throw new EditError('diverged', 'Pending save HEAD changed without its committed turn marker.');
      }
      assert(row.save_message);
      await commitStory(this.#db, row.save_message);
    }
    return { turn: await this.#turn(row), head: await checkRoute(this.#db, this.#route) };
  }

  async prepareSave(expected: Request, message: string): Promise<Turn> {
    return locked(this.#db, this.#route, () => this.#seal(expected, message));
  }

  async finishSave(expected: Request): Promise<{ turn: Turn; head: string }> {
    return locked(this.#db, this.#route, () => this.#finish(expected));
  }

  async save(expected: Request, message: string): Promise<{ turn: Turn; head: string }> {
    return locked(this.#db, this.#route, async () => {
      const sealed = await this.#seal(expected, message);
      return this.#finish(request(sealed, expected.actor));
    });
  }

  async abandon(expected: Request): Promise<Turn> {
    return locked(this.#db, this.#route, () => transaction(this.#db, async () => {
      const row = await this.#authorize(expected, 'open');
      await this.#db.query('DELETE FROM entry');
      await this.#db.query('DELETE FROM node');
      await this.#db.query('INSERT INTO node SELECT * FROM node AS OF ?', [row.base_head]);
      await this.#db.query('INSERT INTO entry SELECT * FROM entry AS OF ?', [row.base_head]);
      await validateGraph(this.#db);
      row.status = 'abandoned';
      row.version = randomUUID();
      await affected(this.#db, 'UPDATE edit_turn SET status = ?, version = ? WHERE singleton = 1',
        [row.status, row.version]);
      return this.#turn(row);
    }));
  }
}
