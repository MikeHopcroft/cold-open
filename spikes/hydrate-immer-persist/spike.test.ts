import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Immutable } from 'immer';
import { createConnection } from 'mysql2/promise';
import type { Connection, RowDataPacket } from 'mysql2/promise';
import { withDolt } from '../dolt-story-tree/runtime.ts';
import { headHash } from '../dolt-story-tree/story.ts';
import { copyItem, edit, moveItem, setText } from './edit.ts';
import { ids, seedStory } from './fixture.ts';
import { hydrate, persist, StaleSnapshotError } from './store.ts';
import type { EntryRow, Snapshot, StoryState } from './model.ts';

interface Fixture {
  db: Connection;
  base: Snapshot;
  peer: (branch?: string) => Promise<Connection>;
}

async function withStory(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'cold-open-immer-test-'));
  try {
    await withDolt(directory, async (db) => {
      await db.query('CREATE DATABASE hydration');
      await db.query('USE hydration');
      await seedStory(db);
      const base = await hydrate(db);
      const [ports] = await db.query<(RowDataPacket & { port: number })[]>('SELECT @@port AS port');
      assert(ports[0]);
      const port = ports[0].port;
      const connections: Connection[] = [];
      const peer = async (branch = base.branch) => {
        const connection = await createConnection({
          host: '127.0.0.1', port, user: 'root', password: '',
          database: `${base.database}/${branch}`, connectTimeout: 3_000,
        });
        connections.push(connection);
        return connection;
      };
      try {
        await run({ db, base, peer });
      } finally {
        for (const connection of connections) connection.destroy();
      }
    });
  } finally {
    await rm(directory, { recursive: true });
  }
}

function list(state: Immutable<StoryState>, id: string, key = 'children') {
  const field = state.nodes[id]?.fields[key];
  assert(field?.type === 'list');
  return field.items;
}

function entry(base: Snapshot, owner: string, key: string, pos = ''): Immutable<EntryRow> {
  const row = base.storage.entries.find((row) =>
    row.node_id === owner && row.field_key === key && row.pos === pos,
  );
  assert(row);
  return row;
}

test('unchanged hydration round-trips every row, type, empty list, and user metadata field', async () => {
  await withStory(async ({ db, base }) => {
    assert.equal(base.state.nodes[ids.project]?.fields._id?.type, 'string');
    assert.equal(base.state.nodes[ids.boat]?.fields.text?.type, 'text');
    assert.deepEqual(list(base.state, ids.project, 'notes'), []);
    const tags = list(base.state, ids.project, 'tags');
    assert.equal(tags.length, 2);
    assert.deepEqual(tags[0]?.value, tags[1]?.value);
    assert.notEqual(tags[0]?.itemId, tags[1]?.itemId);
    const result = await persist(db, base, base.state);
    assert.deepEqual(result.changes, { nodes: [], entries: [] });
    assert.deepEqual(result.snapshot, base);
    assert.deepEqual(await hydrate(db), base);
    assert.equal(await headHash(db), base.head, 'SQL persistence must not create a Dolt commit.');
  });
});

test('Immer renames and edits a shared node without changing unrelated rows or field types', async () => {
  await withStory(async ({ db, base }) => {
    const before = structuredClone(base);
    const next = edit(base, (draft) => {
      setText(draft, ids.arrival, 'title', 'Arrival in the Fog');
      setText(draft, ids.key, 'text', 'A salt-stained key catches the light.');
    });
    assert.deepEqual(base, before, 'Immer must leave the hydrated base untouched.');
    const result = await persist(db, base, next.state);
    assert.deepEqual(result.snapshot.state, next.state);
    assert.deepEqual(result.changes.nodes, []);
    assert.equal(result.changes.entries.length, 2);
    assert(result.changes.entries.every((change) => change.op === 'update'));
    assert.equal(result.snapshot.state.nodes[ids.arrival]?.fields.title?.type, 'string');
    assert.equal(result.snapshot.state.nodes[ids.key]?.fields.text?.type, 'text');
    for (const owner of [ids.arrival, ids.discovery]) {
      assert.deepEqual(result.snapshot.state.nodes[owner]?.fields.related, { type: 'ref', nodeId: ids.key });
    }
    assert.equal(Object.keys(result.snapshot.state.nodes).length, Object.keys(base.state.nodes).length);
    assert.equal(await headHash(db), base.head);
  });
});

test('a cross-scene move updates the same entry and preserves every unaffected position', async () => {
  await withStory(async ({ db, base }) => {
    const moved = list(base.state, ids.arrival)[1];
    assert(moved);
    const next = edit(base, (draft) => {
      moveItem(draft, moved.itemId, ids.arrival, 'children', ids.discovery, 'children', 0);
    });
    const result = await persist(db, base, next.state);
    assert.equal(result.changes.entries.length, 1);
    const change = result.changes.entries[0];
    assert(change?.op === 'update');
    assert.equal(change.before.entry_id, moved.itemId);
    assert.equal(change.after.entry_id, moved.itemId);
    assert.equal(change.after.node_id, ids.discovery);
    assert.equal(change.after.ref_id, ids.key);
    for (const row of base.storage.entries.filter((row) => row.entry_id !== moved.itemId)) {
      assert.deepEqual(result.snapshot.storage.entries.find((current) => current.entry_id === row.entry_id), row);
    }
    assert.deepEqual(await hydrate(db), result.snapshot);
  });
});

test('reordering retains an ordered subset of keys and list swaps avoid transient location collisions', async () => {
  await withStory(async ({ db, base }) => {
    const moved = list(base.state, ids.arrival)[1];
    assert(moved);
    const reordered = edit(base, (draft) => {
      moveItem(draft, moved.itemId, ids.arrival, 'children', ids.arrival, 'children', 0);
    });
    const first = await persist(db, base, reordered.state);
    assert.equal(first.changes.entries.length, 1, 'A two-item reversal needs only one new position.');
    assert(first.changes.entries.every((change) => change.op === 'update'));
    assert.deepEqual(
      list(first.snapshot.state, ids.arrival).map((item) => item.itemId),
      list(base.state, ids.arrival).map((item) => item.itemId).toReversed(),
    );
    const swapped = edit(first.snapshot, (draft) => {
      const arrival = draft.nodes[ids.arrival]?.fields.children;
      const discovery = draft.nodes[ids.discovery]?.fields.children;
      assert(arrival?.type === 'list' && discovery?.type === 'list');
      [arrival.items, discovery.items] = [discovery.items, arrival.items];
    });
    const second = await persist(db, first.snapshot, swapped.state);
    assert.equal(second.changes.entries.length, 3);
    assert(second.changes.entries.every((change) => change.op === 'update'));
    assert.deepEqual(second.snapshot.state, swapped.state);
    assert(second.snapshot.storage.entries.every((row) => !row.field_key.startsWith('$pending-')));
  });
});

test('copied references and equal scalar values have distinct entry ids and survive reload', async () => {
  await withStory(async ({ db, base }) => {
    const reference = list(base.state, ids.arrival)[1];
    const scalar = list(base.state, ids.project, 'tags')[0];
    assert(reference && scalar);
    const copiedRef = randomUUID();
    const copiedScalar = randomUUID();
    const next = edit(base, (draft) => {
      copyItem(draft, reference.itemId, ids.arrival, 'children', ids.arrival, 'children', 2, copiedRef);
      copyItem(draft, scalar.itemId, ids.project, 'tags', ids.project, 'tags', 2, copiedScalar);
    });
    const result = await persist(db, base, next.state);
    assert.equal(result.changes.entries.length, 2);
    assert(result.changes.entries.every((change) => change.op === 'insert'));
    const references = list(result.snapshot.state, ids.arrival);
    assert.deepEqual(references[1]?.value, references[2]?.value);
    assert.notEqual(references[1]?.itemId, references[2]?.itemId);
    assert.equal(references[2]?.itemId, copiedRef);
    assert.equal(list(result.snapshot.state, ids.project, 'tags')[2]?.itemId, copiedScalar);
    assert.deepEqual(await hydrate(db), result.snapshot);
  });
});

test('dangling references, duplicate occurrence ids, and hierarchy cycles are rejected before writes', async () => {
  await withStory(async ({ db, base }) => {
    assert.throws(() => edit(base, (draft) => {
      const ref = draft.nodes[ids.arrival]?.fields.related;
      assert(ref?.type === 'ref');
      ref.nodeId = randomUUID();
    }), /Dangling reference/);
    const existing = list(base.state, ids.arrival)[0];
    assert(existing);
    assert.throws(() => edit(base, (draft) => {
      copyItem(draft, existing.itemId, ids.arrival, 'children', ids.discovery, 'children', 0, existing.itemId);
    }), /cannot occur more than once/);
    assert.throws(() => edit(base, (draft) => {
      const field = draft.nodes[ids.arrival]?.fields.children;
      assert(field?.type === 'list');
      const item = field.items[0];
      assert(item?.value.type === 'ref');
      item.value.nodeId = ids.project;
    }), /cycle/);
    const headerId = entry(base, ids.arrival, 'children').entry_id;
    const invalid = edit(base, (draft) => {
      copyItem(draft, existing.itemId, ids.arrival, 'children', ids.discovery, 'children', 0, headerId);
    });
    await assert.rejects(persist(db, base, invalid.state), /scalar\/header entry id|both a field and a list item/);
    assert.deepEqual(await hydrate(db), base);
  });
});

test('a database constraint failure rolls back earlier updates and releases the branch lock', async () => {
  await withStory(async ({ db }) => {
    await db.query(`ALTER TABLE entry ADD CONSTRAINT reject_blocked
      CHECK (text_value IS NULL OR text_value <> 'Rejected by database')`);
    const base = await hydrate(db);
    const next = edit(base, (draft) => {
      setText(draft, ids.arrival, 'title', 'Updated before the failure');
      setText(draft, ids.boat, 'text', 'Rejected by database');
    });
    await assert.rejects(persist(db, base, next.state), /check constraint/i);
    assert.deepEqual(await hydrate(db), base);
    const retry = edit(base, (draft) => { setText(draft, ids.arrival, 'title', 'A valid retry'); });
    assert.deepEqual((await persist(db, base, retry.state)).snapshot.state, retry.state);
  });
});

test('an advanced HEAD is stale even when the working rows are unchanged', async () => {
  await withStory(async ({ db, base, peer }) => {
    const other = await peer();
    await other.query("CALL DOLT_COMMIT('--allow-empty', '-m', 'Advance history only', '--author', ?)", [
      'Hydration spike <hydration@example.invalid>',
    ]);
    assert.notEqual(await headHash(other), base.head);
    assert.deepEqual((await hydrate(db)).storage, base.storage);
    const next = edit(base, (draft) => { setText(draft, ids.arrival, 'title', 'Stale edit'); });
    await assert.rejects(persist(db, base, next.state), StaleSnapshotError);
    assert.deepEqual((await hydrate(db)).state, base.state);
  });
});

test('unrelated working-state writes are stale even without a new Dolt commit', async () => {
  await withStory(async ({ db, base, peer }) => {
    const other = await peer();
    await other.query("UPDATE entry SET text_value = ? WHERE node_id = ? AND field_key = '_id'", [
      'Changed outside the editor', ids.project,
    ]);
    assert.equal(await headHash(other), base.head);
    const current = await hydrate(other);
    const next = edit(base, (draft) => { setText(draft, ids.boat, 'text', 'Stale prose'); });
    await assert.rejects(persist(db, base, next.state), StaleSnapshotError);
    assert.deepEqual(await hydrate(db), current);
  });
});

test('concurrent persistence calls serialize and the loser rejects its stale base', async () => {
  await withStory(async ({ db, base, peer }) => {
    const other = await peer();
    const first = edit(base, (draft) => { setText(draft, ids.arrival, 'title', 'First writer'); });
    const second = edit(base, (draft) => { setText(draft, ids.discovery, 'title', 'Second writer'); });
    const results = await Promise.allSettled([
      persist(db, base, first.state), persist(other, base, second.state),
    ]);
    const successes = results.filter((result) => result.status === 'fulfilled');
    const failures = results.filter((result) => result.status === 'rejected');
    assert.equal(successes.length, 1);
    assert.equal(failures.length, 1);
    assert(successes[0]?.status === 'fulfilled');
    assert(failures[0]?.status === 'rejected');
    assert(failures[0].reason instanceof StaleSnapshotError);
    assert.deepEqual((await hydrate(db)).state, successes[0].value.snapshot.state);
  });
});

test('branches inherit entry identities and persistence rejects the wrong branch', async () => {
  await withStory(async ({ db, base, peer }) => {
    await db.query('CALL DOLT_BRANCH(?, ?)', ['alternate', base.head]);
    const other = await peer('alternate');
    const alternate = await hydrate(other);
    assert.deepEqual(alternate.storage, base.storage);
    const next = edit(base, (draft) => { setText(draft, ids.arrival, 'title', 'Alternate edit'); });
    await assert.rejects(persist(other, base, next.state), StaleSnapshotError);
    const saved = await persist(other, alternate, next.state);
    assert.deepEqual(saved.snapshot.state, next.state);
    assert.deepEqual(await hydrate(db), base);
    assert.deepEqual(
      saved.snapshot.storage.entries.map((row) => row.entry_id),
      base.storage.entries.map((row) => row.entry_id),
    );
  });
});
