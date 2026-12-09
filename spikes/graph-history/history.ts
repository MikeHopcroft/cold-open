import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { Connection, RowDataPacket } from 'mysql2/promise';
import type { EntryRow, NodeRow } from '../hydrate-immer-persist/model.ts';

export type Scope =
  | { kind: 'nodes'; ids: readonly string[] }
  | { kind: 'fixed-subtree'; rootId: string; revision?: string }
  | { kind: 'historical-subtree'; rootId: string };
export type Strategy = 'diff' | 'snapshots' | 'set';
export interface Commit {
  hash: string;
  parents: string[];
  author: string;
  email: string;
  date: string;
  message: string;
}
interface Flags {
  kind: 'added' | 'removed' | 'modified';
  contentChanged: boolean;
  locationChanged: boolean;
}
export type Change = Flags & (
  | { table: 'node'; id: string; before: NodeRow | null; after: NodeRow | null }
  | { table: 'entry'; id: string; before: EntryRow | null; after: EntryRow | null }
);
export interface HistoryItem {
  commit: Commit;
  baseline: string;
  changes: Change[];
}
export interface Request {
  tip: string;
  scope: Scope;
  ancestry?: 'first-parent' | 'all-parents';
  includeIncomingChildren?: boolean;
}
export interface PreparedHistory {
  tip: string;
  scope: Scope;
  fixedIds: string[] | null;
  membershipRevision: string | null;
  ancestry: 'first-parent' | 'all-parents';
  includeIncomingChildren: boolean;
  commits: Commit[];
  binding: string;
}
export interface Cursor { binding: string; offset: number }
export interface Page {
  tip: string;
  items: HistoryItem[];
  next: Cursor | null;
  coverage: 'complete' | 'more';
  scannedCommits: number;
}
type LogRow = RowDataPacket & {
  commit_hash: string; author: string; author_email: string;
  author_date: Date | string; message: string;
};
type AncestorRow = RowDataPacket & {
  commit_hash: string; parent_hash: string | null; parent_index: number;
};
type DiffRow = RowDataPacket
  & { [K in keyof EntryRow as `from_${K}`]: EntryRow[K] | null }
  & { [K in keyof EntryRow as `to_${K}`]: EntryRow[K] | null }
  & { from_id: string | null; to_id: string | null; from_kind: string | null; to_kind: string | null };
type SetRow = DiffRow & { ordinal: number; row_table: 'node' | 'entry' };

function uuid(id: string): void {
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'Expected a UUID.');
}
function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
function entryChange(before: EntryRow | null, after: EntryRow | null): Change {
  const row = after ?? before;
  assert(row);
  return {
    table: 'entry', id: row.entry_id, before, after,
    kind: before === null ? 'added' : after === null ? 'removed' : 'modified',
    contentChanged: !before || !after || before.type !== after.type
      || before.text_value !== after.text_value || before.ref_id !== after.ref_id,
    locationChanged: !before || !after || before.node_id !== after.node_id
      || before.field_key !== after.field_key || before.pos !== after.pos,
  };
}
function nodeChange(before: NodeRow | null, after: NodeRow | null): Change {
  const row = after ?? before;
  assert(row);
  return {
    table: 'node', id: row.id, before, after,
    kind: before === null ? 'added' : after === null ? 'removed' : 'modified',
    contentChanged: true, locationChanged: false,
  };
}
function diffEntry(row: DiffRow, prefix: 'from' | 'to'): EntryRow | null {
  const id = row[`${prefix}_entry_id`];
  if (id === null) return null;
  const node_id = row[`${prefix}_node_id`];
  const field_key = row[`${prefix}_field_key`];
  const pos = row[`${prefix}_pos`];
  const type = row[`${prefix}_type`];
  assert(node_id !== null && field_key !== null && pos !== null && type !== null);
  return {
    entry_id: id, node_id, field_key, pos, type,
    text_value: row[`${prefix}_text_value`], ref_id: row[`${prefix}_ref_id`],
  };
}
function diffNode(row: DiffRow, prefix: 'from' | 'to'): NodeRow | null {
  const id = row[`${prefix}_id`];
  if (id === null) return null;
  const kind = row[`${prefix}_kind`];
  assert(kind !== null);
  return { id, kind };
}
function ordered(changes: Change[]): Change[] {
  return changes.sort((a, b) => a.table.localeCompare(b.table) || a.id.localeCompare(b.id));
}

function traversal(commits: Commit[], tip: string, ancestry: PreparedHistory['ancestry']): Commit[] {
  const byHash = new Map(commits.map((commit) => [commit.hash, commit]));
  assert(byHash.has(tip), 'Tip must occur in the commit graph.');
  if (ancestry === 'first-parent') {
    const result: Commit[] = [];
    const seen = new Set<string>();
    let hash: string | undefined = tip;
    while (hash) {
      assert(!seen.has(hash), 'Commit graph contains a cycle.');
      seen.add(hash);
      const commit = byHash.get(hash);
      assert(commit, `Missing commit ${hash}.`);
      result.push(commit);
      hash = commit.parents[0];
    }
    return result;
  }
  const children = new Map(commits.map((commit) => [commit.hash, 0]));
  for (const commit of commits) {
    for (const parent of commit.parents) {
      const count = children.get(parent);
      assert(count !== undefined, 'Incomplete ancestry.');
      children.set(parent, count + 1);
    }
  }
  const ready = commits.filter((commit) => children.get(commit.hash) === 0).map(({ hash }) => hash).sort();
  const result: Commit[] = [];
  while (ready.length) {
    const hash = ready.shift();
    assert(hash);
    const commit = byHash.get(hash);
    assert(commit);
    result.push(commit);
    for (const parent of commit.parents) {
      const count = children.get(parent);
      assert(count !== undefined);
      children.set(parent, count - 1);
      if (count === 1) ready.push(parent);
    }
    ready.sort();
  }
  assert.equal(result.length, commits.length, 'Commit graph contains a cycle.');
  return result;
}

export class HistoryReader {
  readonly db: Connection;
  roundTrips = 0;

  constructor(db: Connection) { this.db = db; }

  async query<T extends RowDataPacket>(sql: string, parameters: readonly unknown[] = []): Promise<T[]> {
    this.roundTrips++;
    const [rows] = await this.db.query<T[]>(sql, [...parameters]);
    return rows;
  }

  async revision(revision: string): Promise<string> {
    const rows = await this.query<RowDataPacket & { hash: string }>(
      'SELECT DOLT_HASHOF(?) AS hash', [revision],
    );
    const hash = rows[0]?.hash;
    assert(hash && /^[0-9a-v]{32}$/.test(hash), 'Expected a committed revision.');
    return hash;
  }

  async hasTables(revision: string): Promise<boolean> {
    const rows = await this.query('SHOW TABLES AS OF ?', [revision]);
    const names = new Set(rows.flatMap((row) => Object.values(row)));
    const count = Number(names.has('node')) + Number(names.has('entry'));
    assert(count !== 1, 'Expected both graph tables or neither.');
    return count === 2;
  }

  async subtree(revision: string, root: string, allowAbsent = false): Promise<string[]> {
    uuid(root);
    if (!await this.hasTables(revision)) {
      assert(allowAbsent, 'Root is absent at the selected revision.');
      return [];
    }
    const rows = await this.query<RowDataPacket & { id: string }>(`WITH RECURSIVE descendants(id) AS (
      SELECT id FROM node AS OF ? WHERE id = ?
      UNION DISTINCT
      SELECT e.ref_id FROM entry AS OF ? e JOIN descendants d ON e.node_id = d.id
      JOIN node AS OF ? n ON n.id = e.ref_id
      WHERE e.field_key = 'children' AND e.type = 'ref'
    ) SELECT id FROM descendants ORDER BY id`, [revision, root, revision, revision]);
    assert(allowAbsent || rows.length > 0, 'Root is absent at the selected revision.');
    return rows.map(({ id }) => id);
  }

  async prepare(request: Request): Promise<PreparedHistory> {
    const tip = await this.revision(request.tip);
    const log = await this.query<LogRow>(
      'SELECT commit_hash, author, author_email, author_date, message FROM DOLT_LOG(?)', [tip],
    );
    const ancestors = await this.query<AncestorRow>(`SELECT a.commit_hash, a.parent_hash, a.parent_index
      FROM dolt_commit_ancestors a JOIN DOLT_LOG(?) l ON a.commit_hash = l.commit_hash
      ORDER BY a.commit_hash, a.parent_index`, [tip]);
    const parents = new Map<string, string[]>();
    for (const row of ancestors) {
      if (row.parent_hash === null) continue;
      const list = parents.get(row.commit_hash) ?? [];
      assert.equal(row.parent_index, list.length, 'Parent order must be complete.');
      list.push(row.parent_hash);
      parents.set(row.commit_hash, list);
    }
    const ancestry = request.ancestry ?? 'first-parent';
    const commits = traversal(log.map((row) => ({
      hash: row.commit_hash, parents: parents.get(row.commit_hash) ?? [],
      author: row.author, email: row.author_email,
      date: row.author_date instanceof Date ? row.author_date.toISOString() : row.author_date,
      message: row.message,
    })), tip, ancestry);
    let fixedIds: string[] | null = null;
    let membershipRevision: string | null = null;
    const scope = request.scope;
    if (scope.kind === 'nodes') {
      assert(scope.ids.length > 0, 'Select at least one node.');
      scope.ids.forEach(uuid);
      fixedIds = [...new Set(scope.ids)].sort();
    } else if (scope.kind === 'fixed-subtree') {
      membershipRevision = scope.revision === undefined ? tip : await this.revision(scope.revision);
      fixedIds = await this.subtree(membershipRevision, scope.rootId);
    } else {
      await this.subtree(tip, scope.rootId);
    }
    const includeIncomingChildren = request.includeIncomingChildren ?? false;
    const binding = createHash('sha256').update(JSON.stringify({
      tip, scope, fixedIds, membershipRevision, ancestry, includeIncomingChildren,
    })).digest('hex');
    return {
      tip, scope, fixedIds, membershipRevision, ancestry, includeIncomingChildren, commits, binding,
    };
  }

  async changes(
    before: string, after: string, ids: readonly string[], includeIncoming: boolean, strategy: Exclude<Strategy, 'set'>,
  ): Promise<Change[]> {
    if (ids.length === 0) return [];
    if (strategy === 'snapshots') {
      const read = async (revision: string): Promise<{ nodes: NodeRow[]; entries: EntryRow[]; exists: boolean }> => {
        if (!await this.hasTables(revision)) return { nodes: [], entries: [], exists: false };
        const nodes = await this.query<RowDataPacket & NodeRow>(
          'SELECT id, kind FROM node AS OF ? WHERE id IN (?)', [revision, ids],
        );
        const entries = await this.query<RowDataPacket & EntryRow>(`SELECT
          entry_id, node_id, field_key, pos, type, text_value, ref_id FROM entry AS OF ?
          WHERE node_id IN (?)${includeIncoming
            ? " OR (field_key = 'children' AND type = 'ref' AND ref_id IN (?))" : ''}`,
        includeIncoming ? [revision, ids, ids] : [revision, ids]);
        return { nodes, entries, exists: true };
      };
      const a = await read(before);
      const b = await read(after);
      // Include both images of entries crossing the scope boundary.
      const complete = async (revision: string, image: typeof a, other: typeof a) => {
        const present = new Set(image.entries.map(({ entry_id }) => entry_id));
        const missing = other.entries.map(({ entry_id }) => entry_id).filter((id) => !present.has(id));
        if (image.exists && missing.length) {
          image.entries.push(...await this.query<RowDataPacket & EntryRow>(`SELECT
            entry_id, node_id, field_key, pos, type, text_value, ref_id FROM entry AS OF ?
            WHERE entry_id IN (?)`, [revision, missing]));
        }
      };
      await complete(before, a, b);
      await complete(after, b, a);
      const compare = <T>(old: T[], current: T[], key: (row: T) => string, change: (a: T | null, b: T | null) => Change) => {
        const oldRows = new Map(old.map((row) => [key(row), row]));
        const newRows = new Map(current.map((row) => [key(row), row]));
        return [...new Set([...oldRows.keys(), ...newRows.keys()])].flatMap((id) => {
          const a = oldRows.get(id) ?? null;
          const b = newRows.get(id) ?? null;
          return same(a, b) ? [] : [change(a, b)];
        });
      };
      return ordered([
        ...compare(a.nodes, b.nodes, (row) => row.id, nodeChange),
        ...compare(a.entries, b.entries, (row) => row.entry_id, entryChange),
      ]);
    }
    const nodes = await this.query<DiffRow>(`SELECT * FROM DOLT_DIFF(?, ?, 'node')
      WHERE from_id IN (?) OR to_id IN (?)`, [before, after, ids, ids]);
    const entries = await this.query<DiffRow>(`SELECT * FROM DOLT_DIFF(?, ?, 'entry')
      WHERE from_node_id IN (?) OR to_node_id IN (?)${includeIncoming ? `
      OR (from_field_key = 'children' AND from_type = 'ref' AND from_ref_id IN (?))
      OR (to_field_key = 'children' AND to_type = 'ref' AND to_ref_id IN (?))` : ''}`,
    includeIncoming ? [before, after, ids, ids, ids, ids] : [before, after, ids, ids]);
    return ordered([
      ...nodes.map((row) => nodeChange(diffNode(row, 'from'), diffNode(row, 'to'))),
      ...entries.map((row) => entryChange(diffEntry(row, 'from'), diffEntry(row, 'to'))),
    ]);
  }

  async page(
    prepared: PreparedHistory, options: { cursor?: Cursor; size?: number; scanLimit?: number; strategy?: Strategy } = {},
  ): Promise<Page> {
    const size = options.size ?? 20;
    const scanLimit = options.scanLimit ?? 100;
    assert(Number.isSafeInteger(size) && size > 0, 'Page size must be a positive integer.');
    assert(Number.isSafeInteger(scanLimit) && scanLimit > 0, 'Scan limit must be a positive integer.');
    let offset = options.cursor?.offset ?? 0;
    if (options.cursor) assert.equal(options.cursor.binding, prepared.binding, 'Cursor belongs to another query.');
    assert(Number.isSafeInteger(offset) && offset >= 0 && offset <= prepared.commits.length, 'Invalid cursor offset.');
    if (options.strategy === 'set') return this.setPage(prepared, offset, size, scanLimit);
    const items: HistoryItem[] = [];
    let scannedCommits = 0;
    while (offset < prepared.commits.length && items.length < size && scannedCommits < scanLimit) {
      const commit = prepared.commits[offset++];
      assert(commit);
      scannedCommits++;
      const baseline = commit.parents[0];
      if (!baseline) continue;
      let ids = prepared.fixedIds;
      if (ids === null) {
        assert(prepared.scope.kind === 'historical-subtree');
        ids = [...new Set([
          ...await this.subtree(baseline, prepared.scope.rootId, true),
          ...await this.subtree(commit.hash, prepared.scope.rootId, true),
        ])].sort();
      }
      const changes = await this.changes(baseline, commit.hash, ids,
        prepared.includeIncomingChildren, options.strategy ?? 'diff');
      if (changes.length) items.push({ commit, baseline, changes });
    }
    const next = offset < prepared.commits.length ? { binding: prepared.binding, offset } : null;
    return { tip: prepared.tip, items, next, coverage: next ? 'more' : 'complete', scannedCommits };
  }

  async all(prepared: PreparedHistory, strategy: Strategy = 'diff'): Promise<HistoryItem[]> {
    if (strategy === 'set') {
      return (await this.page(prepared, {
        strategy, size: Math.max(1, prepared.commits.length), scanLimit: Math.max(1, prepared.commits.length),
      })).items;
    }
    const items: HistoryItem[] = [];
    let cursor: Cursor | undefined;
    do {
      const page = await this.page(prepared, { ...(cursor ? { cursor } : {}), strategy });
      items.push(...page.items);
      cursor = page.next ?? undefined;
    } while (cursor);
    return items;
  }

  private async setPage(prepared: PreparedHistory, offset: number, size: number, scanLimit: number): Promise<Page> {
    const end = Math.min(prepared.commits.length, offset + scanLimit);
    const pairs = prepared.commits.slice(offset, end).flatMap((commit, index) => {
      const parent = commit.parents[0];
      return parent ? [{ ordinal: offset + index, child: commit.hash, parent }] : [];
    });
    const items: HistoryItem[] = [];
    if (pairs.length) {
      const parameters: unknown[] = [JSON.stringify(pairs)];
      let selection = '';
      if (prepared.fixedIds === null) {
        assert(prepared.scope.kind === 'historical-subtree');
        selection = `revisions AS (
          SELECT child AS hash FROM pairs UNION SELECT parent AS hash FROM pairs
        ), membership(revision, id) AS (
          SELECT h.commit_hash, h.id FROM dolt_history_node AS OF ? h
          JOIN revisions r ON r.hash = h.commit_hash WHERE h.id = ?
          UNION DISTINCT
          SELECT m.revision, e.ref_id FROM membership m
          JOIN dolt_history_entry AS OF ? e ON e.commit_hash = m.revision AND e.node_id = m.id
          JOIN dolt_history_node AS OF ? n ON n.commit_hash = m.revision AND n.id = e.ref_id
          WHERE e.field_key = 'children' AND e.type = 'ref'
        ), selected AS (
          SELECT DISTINCT p.ordinal, m.id FROM pairs p
          JOIN membership m ON m.revision = p.child OR m.revision = p.parent
        )`;
        parameters.push(prepared.tip, prepared.scope.rootId, prepared.tip, prepared.tip);
      }
      const columns = ['id', 'kind', 'entry_id', 'node_id', 'field_key', 'pos', 'type', 'text_value', 'ref_id'];
      const projection = (table: 'node' | 'entry') => columns.flatMap((column) =>
        (['from', 'to'] as const).map((prefix) => {
          const present = table === 'node' ? column === 'id' || column === 'kind' : column !== 'id' && column !== 'kind';
          return `${present ? `d.${prefix}_${column}` : 'NULL'} AS ${prefix}_${column}`;
        })).join(', ');
      const incoming = prepared.includeIncomingChildren ? `
        OR (d.from_field_key = 'children' AND d.from_type = 'ref' AND d.from_ref_id = s.id)
        OR (d.to_field_key = 'children' AND d.to_type = 'ref' AND d.to_ref_id = s.id)` : '';
      const predicate = (table: 'node' | 'entry'): { sql: string; values: unknown[] } => {
        const key = table === 'node' ? 'id' : 'node_id';
        if (prepared.fixedIds !== null) {
          let sql = `(d.from_${key} IN (?) OR d.to_${key} IN (?)`;
          const values: unknown[] = [prepared.fixedIds, prepared.fixedIds];
          if (table === 'entry' && prepared.includeIncomingChildren) {
            sql += ` OR (d.from_field_key = 'children' AND d.from_type = 'ref' AND d.from_ref_id IN (?))
              OR (d.to_field_key = 'children' AND d.to_type = 'ref' AND d.to_ref_id IN (?))`;
            values.push(prepared.fixedIds, prepared.fixedIds);
          }
          return { sql: `${sql})`, values };
        }
        return {
          sql: `EXISTS (SELECT 1 FROM selected s WHERE s.ordinal = p.ordinal
            AND (d.from_${key} = s.id OR d.to_${key} = s.id ${table === 'entry' ? incoming : ''}))`,
          values: [],
        };
      };
      const nodes = predicate('node');
      const entries = predicate('entry');
      const rows = await this.query<SetRow>(`WITH RECURSIVE pairs AS (
        SELECT ordinal, child, parent FROM JSON_TABLE(?, '$[*]' COLUMNS(
          ordinal INT PATH '$.ordinal', child CHAR(32) PATH '$.child', parent CHAR(32) PATH '$.parent'
        )) p
      ), ${selection ? `${selection},` : ''} changes AS (
        SELECT p.ordinal, 'node' AS row_table, ${projection('node')}
        FROM pairs p JOIN dolt_diff_node AS OF ? d
          ON d.to_commit = p.child AND d.from_commit = p.parent
        WHERE ${nodes.sql}
        UNION ALL
        SELECT p.ordinal, 'entry' AS row_table, ${projection('entry')}
        FROM pairs p JOIN dolt_diff_entry AS OF ? d
          ON d.to_commit = p.child AND d.from_commit = p.parent
        WHERE ${entries.sql}
      ), ranked AS (
        SELECT changes.*, DENSE_RANK() OVER (ORDER BY ordinal) AS change_rank FROM changes
      )
      SELECT * FROM ranked WHERE change_rank <= ?
      ORDER BY ordinal, row_table`, [
        ...parameters, prepared.tip, ...nodes.values,
        prepared.tip, ...entries.values, size,
      ]);
      const byOrdinal = new Map<number, Change[]>();
      for (const row of rows) {
        const changes = byOrdinal.get(row.ordinal) ?? [];
        changes.push(row.row_table === 'node'
          ? nodeChange(diffNode(row, 'from'), diffNode(row, 'to'))
          : entryChange(diffEntry(row, 'from'), diffEntry(row, 'to')));
        byOrdinal.set(row.ordinal, changes);
      }
      for (const [ordinal, changes] of byOrdinal) {
        assert(ordinal >= offset && ordinal < end, 'Diff ordinal must belong to the requested window.');
        const commit = prepared.commits[ordinal];
        const baseline = commit?.parents[0];
        assert(commit && baseline);
        items.push({ commit, baseline, changes: ordered(changes) });
      }
    }
    const last = items.at(-1);
    const consumed = items.length === size && last
      ? prepared.commits.findIndex(({ hash }) => hash === last.commit.hash) + 1 : end;
    const next = consumed < prepared.commits.length ? { binding: prepared.binding, offset: consumed } : null;
    return {
      tip: prepared.tip, items, next, coverage: next ? 'more' : 'complete',
      scannedCommits: consumed - offset,
    };
  }

  async provenance(prepared: PreparedHistory, entryId: string): Promise<{
    entryId: string; row: string; content: string; location: string; creation: string;
  }> {
    uuid(entryId);
    assert.equal(prepared.ancestry, 'first-parent', 'Provenance currently requires first-parent history.');
    const current = await this.query<RowDataPacket & { node_id: string }>(
      'SELECT node_id FROM entry AS OF ? WHERE entry_id = ?', [prepared.tip, entryId],
    );
    assert(current[0], 'Entry must exist at the selected tip.');
    let selected = prepared.fixedIds;
    if (selected === null) {
      assert(prepared.scope.kind === 'historical-subtree');
      selected = await this.subtree(prepared.tip, prepared.scope.rootId);
    }
    assert(selected.includes(current[0].node_id), 'Entry owner must belong to the selected scope.');
    const rows: { change: Change; hash: string }[] = [];
    // Follow stable identity even while the entry was owned outside the current scope.
    for (const commit of prepared.commits) {
      const baseline = commit.parents[0];
      if (!baseline) continue;
      const changes = await this.query<DiffRow>(`SELECT * FROM DOLT_DIFF(?, ?, 'entry')
        WHERE from_entry_id = ? OR to_entry_id = ?`, [baseline, commit.hash, entryId, entryId]);
      assert(changes.length <= 1, 'Expected one diff row per entry identity.');
      const diff = changes[0];
      if (!diff) continue;
      const change = entryChange(diffEntry(diff, 'from'), diffEntry(diff, 'to'));
      rows.push({ change, hash: commit.hash });
      if (change.kind === 'added') break;
    }
    const row = rows[0]?.hash;
    const content = rows.find(({ change }) => change.contentChanged)?.hash;
    const location = rows.find(({ change }) => change.locationChanged)?.hash;
    const creation = rows.find(({ change }) => change.kind === 'added')?.hash;
    assert(row && content && location && creation, 'Scope/history does not cover the full entry lifetime.');
    return { entryId, row, content, location, creation };
  }
}
