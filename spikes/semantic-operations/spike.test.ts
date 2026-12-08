import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createConnection } from 'mysql2/promise';
import type { Connection, RowDataPacket } from 'mysql2/promise';
import { withDolt } from '../dolt-story-tree/runtime.ts';
import type { EntryRow, Image } from '../hydrate-immer-persist/model.ts';
import { ids, seed } from './fixture.ts';
import { Gateway, request } from './gateway.ts';
import type { Request, Turn } from './gateway.ts';
import type { Operation } from './operations.ts';
import { EditError } from './sql.ts';

const route = { database: 'semantic', branch: 'main' };
const field = (nodeId: string, key: string) => ({ nodeId, key });
const destination = (nodeId: string, key = 'children', beforeItemId: string | null = null) =>
  ({ nodeId, key, beforeItemId });
const setTitle = (value: string): Operation =>
  ({ op: 'setField', field: field(ids.arrival, 'title'), value: { type: 'string', value } });
const errorCode = (code: EditError['code']) => (error: unknown) =>
  error instanceof EditError && error.code === code;

function row(image: Image, owner: string, key: string, target?: string): EntryRow {
  const found = image.entries.find((entry) => entry.node_id === owner && entry.field_key === key
    && (target === undefined ? entry.pos === '' : entry.ref_id === target));
  assert(found);
  return found;
}

function changed(before: Image, after: Image): EntryRow[] {
  return after.entries.filter((entry) =>
    JSON.stringify(entry) !== JSON.stringify(before.entries.find((old) => old.entry_id === entry.entry_id)));
}

interface Fixture {
  db: Connection;
  gateway: Gateway;
  turn: Turn;
  initial: Awaited<ReturnType<Gateway['inspect']>>;
  peer: (branch?: string) => Promise<Gateway>;
}

async function withStory(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'cold-open-semantic-test-'));
  try {
    await withDolt(directory, async (db) => {
      await db.query('CREATE DATABASE semantic');
      await db.query('USE semantic');
      await seed(db);
      const gateway = new Gateway(db, route);
      const turn = await gateway.open('author');
      const initial = await gateway.inspect();
      const [ports] = await db.query<(RowDataPacket & { port: number })[]>('SELECT @@port AS port');
      assert(ports[0]);
      const port = ports[0].port;
      const connections: Connection[] = [];
      const peer = async (branch = 'main') => {
        const connection = await createConnection({
          host: '127.0.0.1', port, user: 'root', password: '',
          database: `semantic/${branch}`, connectTimeout: 3_000,
        });
        connections.push(connection);
        return new Gateway(connection, { database: 'semantic', branch });
      };
      try {
        await run({ db, gateway, turn, initial, peer });
      } finally {
        for (const connection of connections) connection.destroy();
      }
    });
  } finally {
    await rm(directory, { recursive: true });
  }
}

test('semantic edits change exactly four entries and Dolt records a move as a modified row', async () => {
  await withStory(async ({ db, gateway, turn, initial }) => {
    const moved = row(initial.image, ids.arrival, 'children', ids.key);
    const copied = randomUUID();
    const result = await gateway.apply(request(turn), [
      setTitle('Arrival in the Fog'),
      { op: 'setField', field: field(ids.key, 'text'), value: { type: 'text', value: 'A salt-stained key glints.' } },
      { op: 'moveItem', itemId: moved.entry_id, destination: destination(ids.discovery) },
      { op: 'copyItem', itemId: moved.entry_id, destination: destination(ids.arrival), newItemId: copied },
    ]);
    assert.deepEqual(result.created, [{ operation: 3, kind: 'entry', id: copied }]);
    const after = await gateway.inspect();
    assert.deepEqual(after.image.nodes, initial.image.nodes);
    assert.equal(after.head, initial.head, 'SQL batches do not create Dolt commits.');
    assert.equal(changed(initial.image, after.image).length, 4);
    const movedAfter = after.image.entries.find((entry) => entry.entry_id === moved.entry_id);
    assert.equal(movedAfter?.node_id, ids.discovery);
    assert.equal(row(after.image, ids.arrival, 'children', ids.key).entry_id, copied);
    for (const owner of [ids.arrival, ids.discovery]) {
      assert.deepEqual(after.state.nodes[owner]?.fields.related, { type: 'ref', nodeId: ids.key });
    }
    const saved = await gateway.save(request(result.turn), 'Move the clue and edit its prose');
    assert.equal(saved.turn.status, 'saved');
    const [diff] = await db.query<(RowDataPacket & { diff_type: string; to_entry_id: string })[]>(
      "SELECT diff_type, to_entry_id FROM DOLT_DIFF(?, ?, 'entry')", [initial.head, saved.head],
    );
    assert.deepEqual(diff.map((entry) => entry.diff_type).sort(), ['added', 'modified', 'modified', 'modified']);
    assert.equal(diff.find((entry) => entry.to_entry_id === moved.entry_id)?.diff_type, 'modified');
    const [status] = await db.query<RowDataPacket[]>('SELECT * FROM dolt_status');
    assert.deepEqual(status, []);
    await assert.rejects(gateway.apply(request(saved.turn), [setTitle('Too late')]), errorCode('turn'));
  });
});

test('reordering and repeated scalar copies preserve unaffected positions and field rename preserves all ids', async () => {
  await withStory(async ({ gateway, turn, initial }) => {
    const boat = row(initial.image, ids.arrival, 'children', ids.boat);
    const key = row(initial.image, ids.arrival, 'children', ids.key);
    const tags = initial.image.entries.filter((entry) => entry.node_id === ids.project
      && entry.field_key === 'tags' && entry.pos !== '').toSorted((a, b) => a.pos.localeCompare(b.pos));
    assert(tags[0] && tags[1]);
    const copy = randomUUID();
    const result = await gateway.apply(request(turn), [
      { op: 'moveItem', itemId: key.entry_id, destination: destination(ids.arrival, 'children', boat.entry_id) },
      { op: 'copyItem', itemId: tags[0].entry_id, destination: destination(ids.project, 'tags'), newItemId: copy },
      { op: 'renameField', field: field(ids.project, 'tags'), newKey: 'labels' },
    ]);
    assert.notEqual(result.turn.version, turn.version);
    const after = await gateway.inspect();
    assert.deepEqual(after.image.entries.find((entry) => entry.entry_id === boat.entry_id), boat);
    const children = after.state.nodes[ids.arrival]?.fields.children;
    assert(children?.type === 'list');
    assert.deepEqual(children.items.map((entry) => entry.itemId), [key.entry_id, boat.entry_id]);
    for (const entry of initial.image.entries.filter((entry) => entry.field_key === 'tags')) {
      assert.deepEqual(after.image.entries.find((current) => current.entry_id === entry.entry_id),
        { ...entry, field_key: 'labels' });
    }
    const labels = after.state.nodes[ids.project]?.fields.labels;
    assert(labels?.type === 'list');
    assert.deepEqual(labels.items.map((entry) => entry.value), Array(3).fill({ type: 'string', value: 'fog' }));
    assert.equal(new Set(labels.items.map((entry) => entry.itemId)).size, 3);
  });
});

test('one batch creates and links content, explicitly replaces a type, then removes only requested identities', async () => {
  await withStory(async ({ gateway, turn, initial }) => {
    const createdNode = randomUUID();
    const link = randomUUID();
    const result = await gateway.apply(request(turn), [
      { op: 'createNode', id: createdNode, kind: 'beat' },
      { op: 'setField', field: field(createdNode, 'text'), value: { type: 'text', value: 'The bell rings.' } },
      { op: 'createList', field: field(createdNode, 'children') },
      { op: 'insertItem', itemId: link, destination: destination(ids.discovery), value: { type: 'ref', nodeId: createdNode } },
      { op: 'removeField', field: field(ids.arrival, 'title') },
      { op: 'setField', field: field(ids.arrival, 'title'), value: { type: 'text', value: 'New title type' } },
    ]);
    const after = await gateway.inspect();
    assert.notEqual(row(after.image, ids.arrival, 'title').entry_id, row(initial.image, ids.arrival, 'title').entry_id);
    assert.equal(after.state.nodes[createdNode]?.fields.text?.type, 'text');
    assert.equal(result.created.length, 5);
    const removed = await gateway.apply(request(result.turn), [
      { op: 'removeItem', itemId: link },
      { op: 'deleteNode', nodeId: createdNode },
    ]);
    assert.equal(removed.created.length, 0);
    const final = await gateway.inspect();
    assert(!Object.hasOwn(final.state.nodes, createdNode));
    assert(!final.image.entries.some((entry) => entry.entry_id === link || entry.node_id === createdNode));
  });
});

test('invalid anchors, unsafe deletion, type changes, occupied fields, and cycles roll back the entire batch', async () => {
  await withStory(async ({ gateway, turn, initial }) => {
    const boat = row(initial.image, ids.arrival, 'children', ids.boat);
    const door = row(initial.image, ids.discovery, 'children', ids.door);
    const invalid: Operation[] = [
      { op: 'insertItem', destination: destination(ids.project, 'notes'), value: { type: 'ref', nodeId: randomUUID() } },
      { op: 'moveItem', itemId: boat.entry_id, destination: destination(ids.arrival, 'children', door.entry_id) },
      { op: 'moveItem', itemId: boat.entry_id, destination: destination(ids.arrival, 'children', randomUUID()) },
      { op: 'moveItem', itemId: boat.entry_id, destination: destination(ids.arrival, 'children', boat.entry_id) },
      { op: 'deleteNode', nodeId: ids.key },
      { op: 'deleteNode', nodeId: ids.project },
      { op: 'setField', field: field(ids.arrival, 'title'), value: { type: 'text', value: 'Different type' } },
      { op: 'renameField', field: field(ids.arrival, 'title'), newKey: 'children' },
      { op: 'insertItem', destination: destination(ids.project), value: { type: 'ref', nodeId: ids.project } },
      { op: 'insertItem', destination: destination(ids.arrival), value: { type: 'string', value: 'Not a reference' } },
    ];
    for (const operation of invalid) {
      await assert.rejects(gateway.apply(request(turn), [setTitle('Must roll back'), operation]));
      assert.deepEqual(await gateway.inspect(), initial);
    }
    await gateway.apply(request(turn), [setTitle('Valid after failures')]);
  });
});

test('final graph checks allow a reference to content created later in the same batch', async () => {
  await withStory(async ({ gateway, turn }) => {
    const id = randomUUID();
    await gateway.apply(request(turn), [
      { op: 'setField', field: field(ids.arrival, 'next'), value: { type: 'ref', nodeId: id } },
      { op: 'createNode', id, kind: 'scene' },
    ]);
    assert.deepEqual((await gateway.inspect()).state.nodes[ids.arrival]?.fields.next, { type: 'ref', nodeId: id });
  });
});

test('a real SQL constraint failure after an earlier update preserves rows and version and releases the lock', async () => {
  await withStory(async ({ db, gateway, turn, initial, peer }) => {
    await db.query("ALTER TABLE entry ADD CONSTRAINT reject_value CHECK (text_value IS NULL OR text_value <> 'REJECT')");
    await assert.rejects(gateway.apply(request(turn), [
      setTitle('Must roll back'),
      { op: 'setField', field: field(ids.key, 'text'), value: { type: 'text', value: 'REJECT' } },
    ]), /check constraint/i);
    assert.deepEqual(await gateway.inspect(), initial);
    await (await peer()).apply(request(turn), [setTitle('Retry on another connection')]);
  });
});

test('separate connections serialize competing batches and reject the stale loser without merging', async () => {
  await withStory(async ({ gateway, turn, peer }) => {
    const other = await peer();
    const results = await Promise.allSettled([
      gateway.apply(request(turn), [setTitle('First')]),
      other.apply(request(turn), [
        { op: 'setField', field: field(ids.discovery, 'title'), value: { type: 'string', value: 'Second' } },
      ]),
    ]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    const rejected = results.find((result) => result.status === 'rejected');
    assert(rejected?.status === 'rejected');
    assert(errorCode('stale')(rejected.reason));
    const state = (await gateway.inspect()).state;
    const first = state.nodes[ids.arrival]?.fields.title;
    const second = state.nodes[ids.discovery]?.fields.title;
    assert(first?.type === 'string' && second?.type === 'string');
    assert.equal(Number(first.value === 'First') + Number(second.value === 'Second'), 1);
  });
});

test('ownership transfer invalidates old requests and routing rejects wrong branches and inherited turns', async () => {
  await withStory(async ({ db, gateway, turn, peer }) => {
    await assert.rejects(gateway.apply(request(turn, 'intruder'), [setTitle('No')]), errorCode('owner'));
    await assert.rejects(gateway.open('other'), errorCode('turn'));
    await db.query('CALL DOLT_BRANCH(?)', ['alternate']);
    const otherBranch = await peer('alternate');
    await assert.rejects(otherBranch.apply(request(turn), [setTitle('No')]), errorCode('branch'));
    await assert.rejects(otherBranch.apply({ ...request(turn), branch: 'alternate' }, [setTitle('No')]), errorCode('turn'));
    await db.query('CALL DOLT_CHECKOUT(?)', ['alternate']);
    await assert.rejects(gateway.apply(request(turn), [setTitle('No')]), errorCode('branch'));
    await db.query('CALL DOLT_CHECKOUT(?)', ['main']);
    const transferred = await gateway.handoff(request(turn), 'agent');
    assert.notEqual(transferred.version, turn.version);
    await assert.rejects(gateway.apply(request(turn), [setTitle('No')]), errorCode('owner'));
    await assert.rejects(gateway.apply({ ...request(turn), actor: 'agent' }, [setTitle('No')]), errorCode('stale'));
    const edited = await gateway.apply(request(transferred), [setTitle('Authorized agent edit')]);
    const saved = await gateway.save(request(edited.turn), 'Save before branching');
    await db.query('CALL DOLT_BRANCH(?)', ['saved-copy']);
    const inherited = await peer('saved-copy');
    await assert.rejects(
      inherited.apply({ ...request(saved.turn), branch: 'saved-copy' }, [setTitle('No')]),
      errorCode('branch'),
    );
    const newTurn = await inherited.open('agent');
    assert.notEqual(newTurn.turnId, saved.turn.turnId);
    await inherited.apply(request(newTurn), [setTitle('Separate branch edit')]);
    assert.deepEqual((await gateway.inspect()).state.nodes[ids.arrival]?.fields.title,
      { type: 'string', value: 'Authorized agent edit' });
  });
});

test('abandon restores the turn base without a Dolt commit and invalidates old turn ids', async () => {
  await withStory(async ({ gateway, turn, initial }) => {
    const result = await gateway.apply(request(turn), [setTitle('Discard me')]);
    const abandoned = await gateway.abandon(request(result.turn));
    assert.equal(abandoned.status, 'abandoned');
    const after = await gateway.inspect();
    assert.deepEqual(after.image, initial.image);
    assert.equal(after.head, initial.head);
    await assert.rejects(gateway.apply(request(abandoned), [setTitle('No')]), errorCode('turn'));
    const next = await gateway.open('author');
    assert.notEqual(next.turnId, turn.turnId);
    assert.notEqual(next.version, abandoned.version);
    await assert.rejects(gateway.apply(request(turn), [setTitle('No')]), errorCode('turn'));
    await gateway.apply(request(next), [setTitle('Next turn')]);
  });
});

test('a bypass Dolt commit is detected while an open turn is active', async () => {
  await withStory(async ({ db, gateway, turn }) => {
    await db.query('CALL DOLT_COMMIT(?, ?, ?, ?, ?)',
      ['--allow-empty', '-m', 'Bypass', '--author', 'Story spike <story-spike@example.invalid>']);
    await assert.rejects(gateway.apply(request(turn), [setTitle('No')]), errorCode('diverged'));
  });
});

test('pending save survives restart and repeated finish recognizes the committed marker without a second commit', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cold-open-semantic-restart-'));
  let pending: Request | undefined;
  let version = '';
  let savedHead = '';
  try {
    await withDolt(directory, async (db) => {
      await db.query('CREATE DATABASE semantic');
      await db.query('USE semantic');
      await seed(db);
      const gateway = new Gateway(db, route);
      const turn = await gateway.open('author');
      const edited = await gateway.apply(request(turn), [setTitle('Survives restart')]);
      const sealed = await gateway.prepareSave(request(edited.turn), 'Recover this pending save');
      assert.equal(sealed.status, 'saving');
      pending = request(sealed);
      version = sealed.version;
      await assert.rejects(gateway.apply(pending, [setTitle('No')]), errorCode('turn'));
      // Stop after the SQL seal, before the Dolt commit, to model an interrupted client.
    });
    await withDolt(directory, async (db) => {
      await db.query('USE semantic');
      const gateway = new Gateway(db, route);
      const before = await gateway.inspect();
      assert.equal(before.turn?.status, 'saving');
      assert.equal(before.turn.version, version);
      assert.deepEqual(before.state.nodes[ids.arrival]?.fields.title, { type: 'string', value: 'Survives restart' });
      assert(pending);
      const finished = await gateway.finishSave(pending);
      assert.equal(finished.turn.status, 'saved');
      savedHead = finished.head;
      // Restart again without changing metadata, as if the finish response was lost.
    });
    await withDolt(directory, async (db) => {
      await db.query('USE semantic');
      const gateway = new Gateway(db, route);
      assert(pending);
      const retried = await gateway.finishSave(pending);
      assert.equal(retried.head, savedHead);
      assert.equal(retried.turn.status, 'saved');
      assert.equal(retried.turn.version, version);
      const [status] = await db.query<RowDataPacket[]>('SELECT * FROM dolt_status');
      assert.deepEqual(status, []);
      const [log] = await db.query<(RowDataPacket & { message: string })[]>('SELECT message FROM dolt_log');
      assert.equal(log.filter((entry) => entry.message === 'Recover this pending save').length, 1);
      const next = await gateway.open('agent');
      assert.notEqual(next.turnId, retried.turn.turnId);
      assert.equal(next.baseHead, savedHead);
    });
  } finally {
    await rm(directory, { recursive: true });
  }
});

test('pending save refuses an unexpected HEAD that does not contain its marker', async () => {
  await withStory(async ({ db, gateway, turn }) => {
    const pending = await gateway.prepareSave(request(turn), 'Pending');
    await db.query('CALL DOLT_CHECKOUT(?, ?, ?)', ['-b', 'unrelated', turn.baseHead]);
    await db.query('CALL DOLT_COMMIT(?, ?, ?, ?, ?)',
      ['--allow-empty', '-m', 'Unrelated branch commit', '--author', 'Story spike <story-spike@example.invalid>']);
    await db.query('CALL DOLT_CHECKOUT(?)', ['main']);
    await db.query('CALL DOLT_RESET(?, ?)', ['--soft', 'unrelated']);
    await assert.rejects(gateway.finishSave(request(pending)), errorCode('diverged'));
  });
});
