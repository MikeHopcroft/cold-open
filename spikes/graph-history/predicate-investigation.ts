import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { createConnection } from 'mysql2/promise';
import type { Connection, RowDataPacket } from 'mysql2/promise';
import { withDolt } from '../dolt-story-tree/runtime.ts';
import { ids, seedStory } from '../hydrate-immer-persist/fixture.ts';

const output = resolve(process.argv[2] ?? join(tmpdir(), 'cold-open-predicate-results.json'));
const repetitions = 10;
const fixtureCount = 3;
interface Pair { child: string; parent: string }
interface Fixture {
  shape: string;
  pairs: Pair[];
  merge: string;
  side: string;
  owner: string | number;
  entry: string | number;
  snapshots: Map<string, RowDataPacket[]>;
  transcript: string[];
}
const multiset = (rows: readonly object[]) => rows.map((row) =>
  JSON.stringify(Object.fromEntries(Object.entries(row).sort(([a], [b]) => a.localeCompare(b))))).sort();
const failures: object[] = [];
const plans: object[] = [];
const runs: object[] = [];
let comparisons = 0;
const versions = new Set<string>();
const failureCounts = new Map<string, number>();

async function createFixture(db: Connection, full: boolean): Promise<Fixture> {
  const transcript: string[] = [];
  const snapshots = new Map<string, RowDataPacket[]>();
  const query = async (sql: string, values: unknown[] = []) => {
    transcript.push(`${db.format(sql, values)};`);
    return db.query<RowDataPacket[]>(sql, values);
  };
  await query('CREATE DATABASE predicate_probe');
  await query('USE predicate_probe');
  const save = async (message: string) => {
    await query("CALL DOLT_ADD('.')");
    await query("CALL DOLT_COMMIT('-m', ?, '--author', 'Predicate probe <probe@example.invalid>')", [message]);
    const [rows] = await query("SELECT DOLT_HASHOF('HEAD') AS hash");
    const hash: unknown = rows[0]?.hash;
    assert(typeof hash === 'string');
    const [image] = await query('SELECT * FROM entry AS OF ? ORDER BY entry_id', [hash]);
    snapshots.set(hash, image);
    return hash;
  };
  let seed: string;
  let owner: string | number;
  let entry: string | number;
  if (full) {
    // The full fixture preserves the schema/data shape of the original observation.
    seed = await seedStory(db);
    transcript.push('-- Full fixture: initialize using hydrate-immer-persist/fixture.ts seedStory.');
    snapshots.set(seed, (await db.query<RowDataPacket[]>('SELECT * FROM entry ORDER BY entry_id'))[0]);
    owner = ids.key;
    const [rows] = await query("SELECT entry_id FROM entry WHERE node_id = ? AND field_key = 'text'", [owner]);
    entry = rows[0]?.entry_id;
    assert(typeof entry === 'string');
    await query("UPDATE entry SET text_value = 'Main edit.' WHERE node_id = ? AND field_key = 'text'", [ids.boat]);
  } else {
    await query('CREATE TABLE entry (entry_id INT PRIMARY KEY, node_id INT NOT NULL, text_value TEXT)');
    await query("INSERT INTO entry VALUES (1, 1, 'Original.'), (2, 2, 'Unrelated.')");
    seed = await save('Seed');
    owner = 1;
    entry = 1;
    await query("UPDATE entry SET text_value = 'Main edit.' WHERE entry_id = 2");
  }
  const main = await save('Main edit');
  await query("CALL DOLT_CHECKOUT('-b', 'probe/side', ?)", [seed]);
  await query("UPDATE entry SET text_value = 'Side edit.' WHERE entry_id = ?", [entry]);
  const side = await save('Side edit');
  await query("CALL DOLT_CHECKOUT('main')");
  await query("CALL DOLT_MERGE('probe/side', '-m', 'Merge side', '--author=Predicate probe <probe@example.invalid>')");
  const [head] = await query("SELECT DOLT_HASHOF('HEAD') AS hash");
  const merge: unknown = head[0]?.hash;
  assert(typeof merge === 'string');
  snapshots.set(merge, (await query('SELECT * FROM entry AS OF ? ORDER BY entry_id', [merge]))[0]);
  const [ancestor] = await query('SELECT DOLT_HASHOF(?) AS hash', [`${seed}~1`]);
  const initial: unknown = ancestor[0]?.hash;
  assert(typeof initial === 'string');
  snapshots.set(initial, []);
  return {
    shape: full ? 'original-schema' : 'minimal', merge, side, owner, entry, snapshots, transcript,
    pairs: [{ child: merge, parent: main }, { child: side, parent: seed },
      { child: main, parent: seed }, { child: seed, parent: initial }],
  };
}

async function investigate(db: Connection, fixture: Fixture, label: string): Promise<void> {
  const { merge, owner, pairs } = fixture;
  const [versionRows] = await db.query<(RowDataPacket & { version: string })[]>('SELECT DOLT_VERSION() AS version');
  assert(versionRows[0]);
  versions.add(versionRows[0].version);
  for (const ancestry of ['all', 'first'] as const) {
    const selected = ancestry === 'all' ? pairs : pairs.filter(({ child }) => child !== fixture.side);
    const expected: object[] = [];
    for (const pair of selected) {
      const before = fixture.snapshots.get(pair.parent);
      const after = fixture.snapshots.get(pair.child);
      assert(before && after);
      const a = before.find((row) => row.entry_id === fixture.entry);
      const b = after.find((row) => row.entry_id === fixture.entry);
      const snapshotExpected = isDeepStrictEqual(a, b) ? [] : [{
        child: pair.child, from_commit: pair.parent, to_commit: pair.child,
        from_entry_id: a?.entry_id ?? null, to_entry_id: b?.entry_id ?? null,
        from_text_value: a?.text_value ?? null, to_text_value: b?.text_value ?? null,
        diff_type: !a ? 'added' : !b ? 'removed' : 'modified',
      }];
      const [direct] = await db.query<RowDataPacket[]>(`SELECT ? AS child, from_commit, to_commit,
        from_entry_id, to_entry_id, from_text_value, to_text_value, diff_type
        FROM DOLT_DIFF(?, ?, 'entry') WHERE from_node_id = ? OR to_node_id = ?`,
      [pair.child, pair.parent, pair.child, owner, owner]);
      assert.deepEqual(multiset(direct), multiset(snapshotExpected), 'Direct diff must agree with snapshots.');
      expected.push(...snapshotExpected);
    }
    const base = `WITH pairs AS (
      SELECT child, parent FROM JSON_TABLE(?, '$[*]' COLUMNS(
        child CHAR(32) PATH '$.child', parent CHAR(32) PATH '$.parent'
      )) p
    ) SELECT p.child, d.from_commit, d.to_commit, d.from_entry_id, d.to_entry_id,
      d.from_text_value, d.to_text_value, d.diff_type FROM pairs p
      JOIN dolt_diff_entry AS OF ? d ON d.to_commit = p.child AND d.from_commit = p.parent
      WHERE (d.from_node_id = ? OR d.to_node_id = ?)`;
    const variants: [string, string, unknown[]][] = [
      ['base', base, []],
      ['in', `${base} AND d.to_commit IN (?)`, [selected.map(({ child }) => child)]],
      ['in-reversed', `${base} AND d.to_commit IN (?)`, [selected.map(({ child }) => child).reverse()]],
    ];
    const native = `SELECT d.to_commit AS child, d.from_commit, d.to_commit,
      d.from_entry_id, d.to_entry_id, d.from_text_value, d.to_text_value, d.diff_type
      FROM dolt_diff_entry AS OF ? d WHERE (d.from_node_id = ? OR d.to_node_id = ?)
      AND (${selected.map(() => '(d.to_commit = ? AND d.from_commit = ?)').join(' OR ')})`;
    const nativeParameters = [merge, owner, owner, ...selected.flatMap(({ child, parent }) => [child, parent])];
    const nativeVariants: [string, string, unknown[]][] = [
      ['no-join', native, nativeParameters],
      ['no-join-in', `${native} AND d.to_commit IN (?)`,
        [...nativeParameters, selected.map(({ child }) => child)]],
    ];
    let mismatches = 0;
    for (let iteration = 0; iteration < repetitions; iteration++) {
      // Reverse execution order to avoid consistently warming one query first.
      const queries = [
        ...variants.map(([variant, sql, extra]): [string, string, unknown[]] =>
          [variant, sql, [JSON.stringify(selected), merge, owner, owner, ...extra]]),
        ...nativeVariants,
      ];
      for (const [variant, sql, parameters] of iteration % 2 ? [...queries].reverse() : queries) {
        const [rows] = await db.query<RowDataPacket[]>(sql, parameters);
        comparisons++;
        if (iteration === 0) {
          const [plan] = await db.query<RowDataPacket[]>(`EXPLAIN FORMAT=tree ${sql}`, parameters);
          plans.push({ label, ancestry, variant, sql: db.format(sql, parameters), plan });
        }
        if (!isDeepStrictEqual(multiset(rows), multiset(expected))) {
          mismatches++;
          const key = `${fixture.shape}/${ancestry}/${variant}`;
          failureCounts.set(key, (failureCounts.get(key) ?? 0) + 1);
          const signature = JSON.stringify({ shape: fixture.shape, ancestry, variant, actual: multiset(rows), expected: multiset(expected) });
          if (!failures.some((failure) => 'signature' in failure && failure.signature === signature)) {
            failures.push({
              signature, label, ancestry, variant, iteration,
              sql: db.format(sql, parameters), expected, actual: rows,
              transcript: fixture.transcript,
            });
          }
        }
      }
    }
    const count = repetitions * (variants.length + nativeVariants.length);
    runs.push({ label, ancestry, comparisons: count, mismatches });
    console.log(`${label}/${ancestry}: ${mismatches}/${count} mismatches`);
  }
}

for (const full of [false, true]) {
  for (let fixtureIndex = 0; fixtureIndex < fixtureCount; fixtureIndex++) {
    const directory = await mkdtemp(join(tmpdir(), 'cold-open-predicate-'));
    let fixture: Fixture | undefined;
    try {
      for (let restart = 0; restart < 2; restart++) {
        await withDolt(directory, async (db) => {
          if (!fixture) fixture = await createFixture(db, full);
          else await db.query('USE predicate_probe');
          const [ports] = await db.query<(RowDataPacket & { port: number })[]>('SELECT @@port AS port');
          assert(ports[0]);
          for (let session = 0; session < 2; session++) {
            const connection = session === 0 ? db : await createConnection({
              host: '127.0.0.1', port: ports[0].port, user: 'root', password: '', database: 'predicate_probe',
            });
            try {
              await investigate(connection, fixture, `${fixture.shape}/${fixtureIndex}/restart${restart}/session${session}`);
            } finally {
              if (connection !== db) connection.destroy();
            }
          }
        });
      }
    } finally {
      await writeFile(output, `${JSON.stringify({
        versions: [...versions], node: process.version, repetitions, fixtureCount,
        comparisons, runs, failureCounts: Object.fromEntries(failureCounts), failures, plans,
      }, null, 2)}\n`);
      await rm(directory, { recursive: true });
    }
  }
}
console.log(`Evidence: ${output}; comparisons=${comparisons}; distinct failures=${failures.length}`);
if (failures.length) process.exitCode = 1;
