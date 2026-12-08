import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withDolt } from '../dolt-story-tree/runtime.ts';
import { commitStory } from '../dolt-story-tree/story.ts';
import { ids, seedStory } from '../hydrate-immer-persist/fixture.ts';

const directory = await mkdtemp(join(tmpdir(), 'cold-open-history-probe-'));
try {
  await withDolt(directory, async (db) => {
    await db.query('CREATE DATABASE history_probe');
    await db.query('USE history_probe');
    const seed = await seedStory(db);
    await db.query('UPDATE entry SET text_value = ? WHERE node_id = ? AND field_key = ?',
      ['Edited prose.', ids.boat, 'text']);
    const tip = await commitStory(db, 'Edit boat');
    await db.query('CALL DOLT_BRANCH(?, ?)', ['history/slash', seed]);
    const probes: [string, string, unknown[]][] = [
      ['log schema', 'DESCRIBE dolt_log', []],
      ['ancestors schema', 'DESCRIBE dolt_commit_ancestors', []],
      ['log', 'SELECT * FROM DOLT_LOG(?)', [tip]],
      ['log parents', 'SELECT commit_hash, parents FROM DOLT_LOG(?, ?)', ['--parents', tip]],
      ['ancestors', 'SELECT * FROM dolt_commit_ancestors', []],
      ['historical tables', 'SHOW TABLES AS OF ?', [seed]],
      ['history rows', 'SELECT * FROM dolt_history_entry WHERE node_id = ? LIMIT 10', [ids.boat]],
      ['diff', "SELECT * FROM DOLT_DIFF(?, ?, 'entry')", [seed, tip]],
      ['historical CTE', `WITH RECURSIVE descendants(id) AS (
        SELECT id FROM node AS OF ? WHERE id = ?
        UNION DISTINCT SELECT e.ref_id FROM entry AS OF ? e
        JOIN descendants d ON e.node_id = d.id
        WHERE e.field_key = 'children' AND e.type = 'ref'
      ) SELECT id FROM descendants ORDER BY id`, [seed, ids.project, seed]],
      ['CTE plus history', `WITH RECURSIVE descendants(id) AS (
        SELECT id FROM node AS OF ? WHERE id = ?
        UNION DISTINCT SELECT e.ref_id FROM entry AS OF ? e
        JOIN descendants d ON e.node_id = d.id
        WHERE e.field_key = 'children' AND e.type = 'ref'
      ) SELECT h.commit_hash, h.entry_id FROM dolt_history_entry h
        JOIN descendants d ON h.node_id = d.id`, [seed, ids.arrival, seed]],
      ['CTE plus diff', `WITH RECURSIVE descendants(id) AS (
        SELECT id FROM node AS OF ? WHERE id = ?
        UNION DISTINCT SELECT e.ref_id FROM entry AS OF ? e
        JOIN descendants d ON e.node_id = d.id
        WHERE e.field_key = 'children' AND e.type = 'ref'
      ) SELECT x.diff_type FROM DOLT_DIFF(?, ?, 'entry') x
        JOIN descendants d ON x.to_node_id = d.id OR x.from_node_id = d.id`,
      [seed, ids.arrival, seed, seed, tip]],
      ['slash AS OF', 'SELECT COUNT(*) AS count FROM node AS OF ?', ['history/slash']],
      ['qualified slash', 'SELECT COUNT(*) AS count FROM `history_probe/history/slash`.node', []],
      ['native blame', 'SELECT * FROM dolt_blame_entry LIMIT 1', []],
      ['history plan', 'EXPLAIN SELECT * FROM dolt_history_entry WHERE node_id = ?', [ids.boat]],
      ['history tree plan', 'EXPLAIN FORMAT=tree SELECT * FROM dolt_history_entry WHERE node_id = ?', [ids.boat]],
    ];
    for (const [label, sql, parameters] of probes) {
      try {
        const [rows] = await db.query(sql, parameters);
        console.log(JSON.stringify({ label, rows }, null, 2));
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        console.log(JSON.stringify({ label, error: error.message }));
      }
    }
  });
} finally {
  await rm(directory, { recursive: true });
}
