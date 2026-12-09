import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withDolt } from '../dolt-story-tree/runtime.ts';
import { commitStory, headHash } from '../dolt-story-tree/story.ts';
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
    await db.query('CALL DOLT_CHECKOUT(?, ?, ?)', ['-b', 'history/side', seed]);
    await db.query("UPDATE entry SET text_value = 'Side edit.' WHERE node_id = ? AND field_key = 'text'", [ids.key]);
    const side = await commitStory(db, 'Side edit');
    await db.query('CALL DOLT_CHECKOUT(?)', ['main']);
    await db.query('CALL DOLT_MERGE(?, ?, ?, ?)',
      ['history/side', '-m', 'Merge side', '--author=History spike <history@example.invalid>']);
    const merge = await headHash(db);
    const pairs = JSON.stringify([
      { child: merge, parent: tip }, { child: side, parent: seed },
      { child: tip, parent: seed }, { child: seed, parent: await headHash(db, `${seed}~1`) },
    ]);
    const mergeDiff = `WITH pairs AS (
      SELECT child, parent FROM JSON_TABLE(?, '$[*]' COLUMNS(
        child CHAR(32) PATH '$.child', parent CHAR(32) PATH '$.parent'
      )) p
    ) SELECT p.child, d.from_commit, d.to_commit FROM pairs p
      JOIN dolt_diff_entry AS OF ? d ON d.to_commit = p.child AND d.from_commit = p.parent
      WHERE (d.from_node_id = ? OR d.to_node_id = ?)`;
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
      ['native diff schema', 'DESCRIBE dolt_diff_entry', []],
      ['native diff rows', `SELECT from_commit, to_commit, from_entry_id, to_entry_id, diff_type
        FROM dolt_diff_entry WHERE from_node_id = ? OR to_node_id = ?`, [ids.boat, ids.boat]],
      ['correlated diff', `SELECT p.child, d.diff_type FROM
        (SELECT ? AS parent, ? AS child) p
        JOIN DOLT_DIFF(p.parent, p.child, 'entry') d ON TRUE`, [seed, tip]],
      ['lateral diff', `SELECT p.child, d.diff_type FROM
        (SELECT ? AS parent, ? AS child) p
        JOIN LATERAL (SELECT * FROM DOLT_DIFF(p.parent, p.child, 'entry')) d ON TRUE`, [seed, tip]],
      ['native diff join pairs pinned', `WITH pairs AS (SELECT ? AS parent, ? AS child)
        SELECT d.from_commit, d.to_commit, d.diff_type
        FROM pairs p JOIN dolt_diff_entry AS OF ? d ON d.from_commit = p.parent AND d.to_commit = p.child`, [seed, tip, tip]],
      ['native diff AS OF', `SELECT from_commit, to_commit, diff_type
        FROM dolt_diff_entry AS OF ? WHERE from_node_id = ? OR to_node_id = ?`, [seed, ids.boat, ids.boat]],
      ['JSON_TABLE pairs', `SELECT * FROM JSON_TABLE(?, '$[*]' COLUMNS(
        ordinal INT PATH '$.ordinal', parent VARCHAR(32) PATH '$.parent', child VARCHAR(32) PATH '$.child'
      )) p`, [JSON.stringify([{ ordinal: 0, parent: seed, child: tip }])]],
      ['recursive pairs and native diff', `WITH RECURSIVE pairs(child, parent, depth) AS (
        SELECT commit_hash, parent_hash, 0 FROM dolt_commit_ancestors
          WHERE commit_hash = ? AND parent_index = 0
        UNION ALL
        SELECT a.commit_hash, a.parent_hash, p.depth + 1
          FROM dolt_commit_ancestors a JOIN pairs p ON a.commit_hash = p.parent
          WHERE a.parent_index = 0
      ) SELECT p.depth, d.to_commit, d.diff_type FROM pairs p
        JOIN dolt_diff_entry AS OF ? d ON d.to_commit = p.child AND d.from_commit = p.parent
        WHERE d.from_node_id = ? OR d.to_node_id = ?`, [tip, tip, ids.boat, ids.boat]],
      ['merge native diff without commit IN', mergeDiff, [pairs, merge, ids.key, ids.key]],
      ['merge native diff with commit IN', `${mergeDiff} AND d.to_commit IN (?)`,
        [pairs, merge, ids.key, ids.key, [merge, side, tip, seed]]],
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
