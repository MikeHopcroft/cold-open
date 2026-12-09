import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { connect } from 'node:net';
import type { Socket } from 'node:net';
import { cpus, platform, release, tmpdir, totalmem } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';
import { createConnection } from 'mysql2/promise';
import type { Connection, RowDataPacket } from 'mysql2/promise';
import { withDolt } from '../dolt-story-tree/runtime.ts';
import { commitStory } from '../dolt-story-tree/story.ts';
import { seedStory } from '../hydrate-immer-persist/fixture.ts';
import { HistoryReader } from './history.ts';
import type { HistoryItem, Request, Strategy } from './history.ts';

const profile = process.argv[2] ?? 'default';
assert(['default', 'long', 'wide'].includes(profile), 'Use default, long, or wide.');
const nodeCount = profile === 'wide' ? 5_000 : 1_000;
const fieldsPerNode = profile === 'wide' ? 20 : 50;
const editCount = profile === 'long' ? 1_000 : 200;
const samples = 3;
const nodeId = (index: number) => `50000000-0000-4000-8000-${(index + 1).toString(16).padStart(12, '0')}`;
const prose = 'The synthetic scene contains a door, a lamp, and a quiet conversation. '.repeat(15);
const directory = await mkdtemp(join(tmpdir(), 'cold-open-history-bench-'));
let socket: Socket | undefined;
let measuredConnection: Connection | undefined;
class DelayedReader extends HistoryReader {
  addedWaitMs = 0;
  override async query<T extends RowDataPacket>(sql: string, parameters: readonly unknown[] = []): Promise<T[]> {
    const start = performance.now();
    await delay(20);
    this.addedWaitMs += performance.now() - start;
    return super.query<T>(sql, parameters);
  }
}
try {
  await withDolt(directory, async (db) => {
    await db.query('CREATE DATABASE history_bench');
    await db.query('USE history_bench');
    const constructionStart = performance.now();
    await seedStory(db);
    await db.query('DELETE FROM entry');
    await db.query('DELETE FROM node');
    await db.query('INSERT INTO node (id, kind) VALUES ?',
      [Array.from({ length: nodeCount }, (_, index) => [nodeId(index), index === 0 ? '$project' : 'scene'])]);
    let serial = 0;
    let batch: unknown[][] = [];
    const flush = async () => {
      if (!batch.length) return;
      await db.query(`INSERT INTO entry
        (entry_id, node_id, field_key, pos, type, text_value, ref_id) VALUES ?`, [batch]);
      batch = [];
    };
    const add = async (node: number, field: string, pos: string, type: string, text: string | null, ref: string | null) => {
      batch.push([`60000000-0000-4000-8000-${(++serial).toString(16).padStart(12, '0')}`,
        nodeId(node), field, pos, type, text, ref]);
      if (batch.length >= 1_000) await flush();
    };
    for (let node = 0; node < nodeCount; node++) {
      for (let field = 0; field < fieldsPerNode; field++) {
        await add(node, field === 0 ? 'body' : `field${field}`, '', field === 0 ? 'text' : 'string',
          field === 0 ? prose : `Value ${node}:${field}`, null);
      }
      await add(node, 'children', '', 'list', null, null);
      if (node > 0) {
        await add(Math.floor((node - 1) / 8), 'children', node.toString().padStart(6, '0'), 'ref', null, nodeId(node));
      }
    }
    // A second occurrence tests deduplicated DAG traversal without changing ownership.
    await add(1, 'children', 'shared', 'ref', null, nodeId(nodeCount - 1));
    await flush();
    const seed = await commitStory(db, 'Generate benchmark graph');
    const edits: { hash: string; owner: string }[] = [];
    for (let index = 0; index < editCount; index++) {
      const owner = nodeId(index % 4 === 0 ? nodeCount - 1 : (index * 73) % (nodeCount - 1));
      await db.query("UPDATE entry SET text_value = ? WHERE node_id = ? AND field_key = 'body'",
        [`${prose}\nEdit ${index}.`, owner]);
      edits.push({ hash: await commitStory(db, `Edit ${index}`), owner });
    }
    const constructionMs = performance.now() - constructionStart;
    const [ports] = await db.query<(RowDataPacket & { port: number })[]>('SELECT @@port AS port');
    assert(ports[0]);
    const measuredSocket = connect({ host: '127.0.0.1', port: ports[0].port });
    socket = measuredSocket;
    measuredConnection = await createConnection({
      stream: measuredSocket, user: 'root', password: '', database: 'history_bench',
    });
    let reader = new HistoryReader(measuredConnection);
    const tip = await reader.revision('HEAD');
    const versions = await reader.query<RowDataPacket & { version: string }>('SELECT DOLT_VERSION() AS version');
    const counts = await reader.query<RowDataPacket & { nodes: number; entries: number; commits: number }>(
      `SELECT (SELECT COUNT(*) FROM node) AS nodes, (SELECT COUNT(*) FROM entry) AS entries,
        (SELECT COUNT(*) FROM DOLT_LOG(?)) AS commits`, [tip],
    );
    const report: Record<string, unknown> = {
      profile, dolt: versions[0]?.version, node: process.version,
      os: `${platform()} ${release()}`, cpu: cpus()[0]?.model, logicalCpus: cpus().length,
      hostMemoryGiB: totalmem() / 1024 ** 3,
      counts: counts[0], fieldsPerNode, proseBytesPerNode: Buffer.byteLength(prose),
      editCount, constructionMs, samples, warmups: 1, tip,
      semantics: 'Warm local reads; preparation loads ancestry; diffs compare first parent; no working overlay.',
    };
    const measurements: unknown[] = [];
    const measure = async (
      label: string, run: () => Promise<{ value: unknown; rows: number }>, sampleCount = samples, warmups = 1,
    ) => {
      console.error(`Measuring ${label}`);
      for (let warmup = 0; warmup < warmups; warmup++) await run();
      const times: number[] = [];
      const trips: number[] = [];
      const bytes: number[] = [];
      const rows: number[] = [];
      const sent: number[] = [];
      const received: number[] = [];
      const addedWait: number[] = [];
      for (let sample = 0; sample < sampleCount; sample++) {
        const startTrips = reader.roundTrips;
        const startSent = measuredSocket.bytesWritten;
        const startReceived = measuredSocket.bytesRead;
        const startWait = reader instanceof DelayedReader ? reader.addedWaitMs : 0;
        const start = performance.now();
        const result = await run();
        bytes.push(Buffer.byteLength(JSON.stringify(result.value)));
        times.push(performance.now() - start);
        trips.push(reader.roundTrips - startTrips);
        rows.push(result.rows);
        sent.push(measuredSocket.bytesWritten - startSent);
        received.push(measuredSocket.bytesRead - startReceived);
        addedWait.push((reader instanceof DelayedReader ? reader.addedWaitMs : 0) - startWait);
      }
      times.sort((a, b) => a - b);
      const measurement = {
        label, samples: sampleCount, warmups, p50Ms: times[Math.ceil(sampleCount * 0.5) - 1],
        p95Ms: times[Math.ceil(sampleCount * 0.95) - 1], maxMs: times.at(-1),
        sqlRoundTrips: trips, returnedRows: rows, serializedBytes: bytes,
        mysqlBytesSent: sent, mysqlBytesReceived: received,
        addedWaitMs: addedWait,
      };
      measurements.push(measurement);
      console.error(`${label}: p50=${measurement.p50Ms?.toFixed(1)} ms, requests=${trips[0]}`);
    };
    const scopes: [string, Request['scope']][] = [
      ['node', { kind: 'nodes', ids: [nodeId(nodeCount - 1)] }],
      ['list10', { kind: 'nodes', ids: Array.from({ length: 10 }, (_, i) => nodeId(nodeCount - i - 1)) }],
      ['list100', { kind: 'nodes', ids: Array.from({ length: 100 }, (_, i) => nodeId(nodeCount - i - 1)) }],
      ['small-subtree', { kind: 'fixed-subtree', rootId: nodeId(50) }],
      ['whole-graph', { kind: 'fixed-subtree', rootId: nodeId(0) }],
    ];
    for (const [label, scope] of scopes) {
      await measure(`${label}/prepare`, async () => {
        const prepared = await reader.prepare({ tip, scope });
        return { value: { tip: prepared.tip, ids: prepared.fixedIds, commits: prepared.commits.length }, rows: prepared.commits.length };
      });
      const prepared = await reader.prepare({ tip, scope });
      assert(prepared.fixedIds);
      const selected = new Set(prepared.fixedIds);
      const expected = [...edits].reverse().filter(({ owner }) => selected.has(owner)).map(({ hash }) => hash).concat(seed);
      let verifiedDiff: HistoryItem[] | undefined;
      const strategies: Strategy[] = label === 'node' || label === 'small-subtree' ? ['diff', 'snapshots', 'set'] : ['diff', 'set'];
      for (const strategy of strategies) {
        await measure(`${label}/${strategy}/first-page`, async () => {
          const page = await reader.page(prepared, { size: 10, scanLimit: 100, strategy });
          const scanned = new Set(prepared.commits.slice(0, page.scannedCommits).map(({ hash }) => hash));
          assert.deepEqual(page.items.map(({ commit }) => commit.hash), expected.filter((hash) => scanned.has(hash)).slice(0, 10));
          return { value: page, rows: page.items.length };
        });
        await measure(`${label}/${strategy}/complete`, async () => {
          const startAllTrips = reader.roundTrips;
          const items = await reader.all(prepared, strategy);
          assert.deepEqual(items.map(({ commit }) => commit.hash), expected);
          if (strategy === 'diff') verifiedDiff = items;
          else assert.deepEqual(items, verifiedDiff);
          if (strategy === 'set') assert.equal(reader.roundTrips - startAllTrips, 1);
          return { value: items, rows: items.length };
        });
      }
    }
    await measure('small-subtree/resolve', async () => {
      const ids = await reader.subtree(tip, nodeId(50));
      return { value: ids, rows: ids.length };
    });
    const prepared = await reader.prepare({ tip, scope: { kind: 'nodes', ids: [nodeId(nodeCount - 1)] } });
    const body = await reader.query<RowDataPacket & { entry_id: string }>(
      "SELECT entry_id FROM entry WHERE node_id = ? AND field_key = 'body'", [nodeId(nodeCount - 1)],
    );
    assert(body[0]);
    const bodyId = body[0].entry_id;
    await measure('node/provenance', async () => {
      const value = await reader.provenance(prepared, bodyId);
      assert.equal(value.content, [...edits].reverse().find(({ owner }) => owner === nodeId(nodeCount - 1))?.hash);
      return { value, rows: 1 };
    });
    await measure('node/native-history-snapshot-rows', async () => {
      const rows = await reader.query(`SELECT entry_id, commit_hash FROM dolt_history_entry
        WHERE node_id = ?`, [nodeId(nodeCount - 1)]);
      return { value: rows, rows: rows.length };
    });
    reader = new DelayedReader(measuredConnection);
    for (const strategy of ['diff', 'set'] as const) {
      await measure(`added-20ms/node/${strategy}/prepare-and-first-page`, async () => {
        const query = await reader.prepare({ tip, scope: { kind: 'nodes', ids: [nodeId(nodeCount - 1)] } });
        const page = await reader.page(query, { size: 10, scanLimit: 100, strategy });
        assert.deepEqual(page.items.map(({ commit }) => commit.hash),
          [...edits].reverse().filter(({ owner }) => owner === nodeId(nodeCount - 1)).slice(0, 10).map(({ hash }) => hash));
        return { value: page, rows: page.items.length };
      });
      if (profile === 'default') {
        await measure(`added-20ms/node/${strategy}/complete`, async () => {
          const items = await reader.all(prepared, strategy);
          assert.deepEqual(items.map(({ commit }) => commit.hash),
            [...edits].reverse().filter(({ owner }) => owner === nodeId(nodeCount - 1)).map(({ hash }) => hash).concat(seed));
          return { value: items, rows: items.length };
        }, 1, 0);
      }
    }
    report.measurements = measurements;
    report.clientRssBytesAtEnd = process.memoryUsage().rss;
    console.log(JSON.stringify(report, null, 2));
    measuredConnection.destroy();
    measuredConnection = undefined;
  });
} finally {
  measuredConnection?.destroy();
  socket?.destroy();
  await rm(directory, { recursive: true });
}
