import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { RowDataPacket } from 'mysql2/promise';
import { withDolt } from '../dolt-story-tree/runtime.ts';

// No graph schema, CTE, join, JSON_TABLE, or application history adapter.
const directory = await mkdtemp(join(tmpdir(), 'cold-open-predicate-minimal-'));
let mismatch = false;
try {
  await withDolt(directory, async (db) => {
    if (process.argv[2] === '--sql') {
      const sql = await readFile(new URL('./predicate-repro.sql', import.meta.url), 'utf8');
      const results: RowDataPacket[][] = [];
      for (const statement of sql.split(';').map((part) => part.trim()).filter(Boolean)) {
        const [rows] = await db.query<RowDataPacket[]>(statement);
        if (statement.startsWith('SELECT ')) results.push(rows);
      }
      assert.equal(results.length, 2);
      const keys = (rows: RowDataPacket[]) => rows.map((row) => JSON.stringify(row)).sort();
      assert(results[0] && results[1]);
      mismatch = JSON.stringify(keys(results[0])) !== JSON.stringify(keys(results[1]));
      console.log(JSON.stringify({ sqlFile: true, equal: !mismatch, results }, null, 2));
      return;
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      await db.query(`CREATE DATABASE repro${attempt}`);
      await db.query(`USE repro${attempt}`);
      const commit = async (message: string) => {
        await db.query("CALL DOLT_ADD('.')");
        await db.query("CALL DOLT_COMMIT('-m', ?, '--author', 'Repro <repro@example.invalid>')", [message]);
        const [rows] = await db.query<(RowDataPacket & { hash: string })[]>(
          "SELECT DOLT_HASHOF('HEAD') AS hash",
        );
        assert(rows[0]);
        return rows[0].hash;
      };
      await db.query('CREATE TABLE entry (entry_id INT PRIMARY KEY, node_id INT NOT NULL, text_value TEXT)');
      await db.query("INSERT INTO entry VALUES (1, 1, 'Original.'), (2, 2, 'Unrelated.')");
      const seed = await commit('Seed');
      await db.query("UPDATE entry SET text_value = 'Main edit.' WHERE entry_id = 2");
      const main = await commit('Main edit');
      await db.query("CALL DOLT_CHECKOUT('-b', 'side', ?)", [seed]);
      await db.query("UPDATE entry SET text_value = 'Side edit.' WHERE entry_id = 1");
      const side = await commit('Side edit');
      await db.query("CALL DOLT_CHECKOUT('main')");
      await db.query("CALL DOLT_MERGE('side', '-m', 'Merge side', '--author=Repro <repro@example.invalid>')");
      const [head] = await db.query<(RowDataPacket & { hash: string })[]>("SELECT DOLT_HASHOF('HEAD') AS hash");
      assert(head[0]);
      const merge = head[0].hash;
      const columns = 'from_commit, to_commit, from_entry_id, to_entry_id, from_text_value, to_text_value, diff_type';
      const base = `SELECT ${columns} FROM dolt_diff_entry
        WHERE (from_node_id = 1 OR to_node_id = 1)`;
      const [original] = await db.query<RowDataPacket[]>(base);
      const [filtered] = await db.query<RowDataPacket[]>(`${base} AND to_commit IN (?)`, [[seed, main, side, merge]]);
      const keys = (rows: RowDataPacket[]) => rows.map((row) => JSON.stringify(row)).sort();
      assert.equal(original.length, 3, 'Expected creation, side edit, and merge first-parent change.');
      const equal = JSON.stringify(keys(original)) === JSON.stringify(keys(filtered));
      console.log(JSON.stringify({ attempt, equal, original, filtered }, null, 2));
      mismatch ||= !equal;
    }
  });
} finally {
  await rm(directory, { recursive: true });
}
assert(!mismatch, 'Redundant to_commit IN changed the diff row multiset.');
