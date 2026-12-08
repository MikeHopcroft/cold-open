import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { RowDataPacket } from 'mysql2/promise';
import { withDolt } from './runtime.ts';

test('stops after SQL failure and preserves committed data across restart', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cold-open-dolt-runtime-test-'));
  let port: number | undefined;
  let hash: string | undefined;
  try {
    await assert.rejects(withDolt(directory, async (db) => {
      const [ports] = await db.query<(RowDataPacket & { port: number })[]>(
        'SELECT @@port AS port',
      );
      assert(ports[0]);
      port = ports[0].port;
      await db.query('CREATE DATABASE lifecycle');
      await db.query('USE lifecycle');
      await db.query('CREATE TABLE marker (id INT PRIMARY KEY)');
      await db.query('INSERT INTO marker VALUES (1)');
      await db.query("CALL DOLT_COMMIT('-A', '-m', 'Persist marker', '--author', ?)", [
        'Story spike <story-spike@example.invalid>',
      ]);
      const [hashes] = await db.query<(RowDataPacket & { hash: string })[]>(
        "SELECT DOLT_HASHOF('HEAD') AS hash",
      );
      assert(hashes[0]);
      hash = hashes[0].hash;
      await db.query('SELECT * FROM missing_table');
    }), { code: 'ER_NO_SUCH_TABLE' });
    assert(port);
    const socket = connect({ host: '127.0.0.1', port });
    try {
      await assert.rejects(once(socket, 'connect'), { code: 'ECONNREFUSED' });
    } finally {
      socket.destroy();
    }
    await withDolt(directory, async (db) => {
      await db.query('USE lifecycle');
      const [rows] = await db.query<(RowDataPacket & { id: number; hash: string })[]>(
        "SELECT id, DOLT_HASHOF('HEAD') AS hash FROM marker",
      );
      assert.deepEqual(rows.map(({ id, hash }) => ({ id, hash })), [{ id: 1, hash }]);
    });
  } finally {
    await rm(directory, { recursive: true });
  }
});

test('reports a missing Dolt executable without running the scenario', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cold-open-dolt-missing-test-'));
  const previous = process.env.DOLT_BIN;
  process.env.DOLT_BIN = join(directory, 'missing-dolt');
  try {
    await assert.rejects(withDolt(directory, async () => {
      assert.fail('Scenario must not run when the executable is missing.');
    }), { code: 'ENOENT' });
  } finally {
    if (previous === undefined) delete process.env.DOLT_BIN;
    else process.env.DOLT_BIN = previous;
    await rm(directory, { recursive: true });
  }
});
