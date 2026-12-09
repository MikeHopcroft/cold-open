import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { canonicalJson } from '../hydrate-immer-persist/model.ts';
import type { EntryRow, Image, NodeRow } from '../hydrate-immer-persist/model.ts';

export type { EntryRow, Image, NodeRow };
export const digest = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex');
export const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
export interface Cursor { query: string; offset: number }
export interface Limits { size?: number; maxBytes?: number; cursor?: Cursor }
export interface Page<T> {
  query: string;
  revisions: string[];
  collection: string;
  selection: unknown;
  items: T[];
  coverage: { state: 'complete' | 'paged' | 'budget'; total: number; next: Cursor | null };
}
export function page<T>(
  identity: unknown, revisions: string[], collection: string, rows: T[], limits: Limits = {},
): Page<T> {
  const query = digest({ identity, revisions, collection });
  const size = limits.size ?? 20;
  const maxBytes = limits.maxBytes ?? 16_384;
  assert(Number.isSafeInteger(size) && size > 0, 'Page size must be a positive integer.');
  assert(Number.isSafeInteger(maxBytes) && maxBytes > 0, 'Byte budget must be a positive integer.');
  const offset = limits.cursor?.offset ?? 0;
  assert(!limits.cursor || limits.cursor.query === query, 'Cursor does not belong to this revision/query.');
  assert(Number.isSafeInteger(offset) && offset >= 0 && offset <= rows.length, 'Invalid cursor offset.');
  const result = (items: T[], state: Page<T>['coverage']['state']): Page<T> => ({
    query, revisions, collection, selection: identity, items,
    coverage: {
      state, total: rows.length,
      next: offset + items.length < rows.length ? { query, offset: offset + items.length } : null,
    },
  });
  const envelope = result([], offset < rows.length ? 'budget' : 'complete');
  assert(bytes(envelope) <= maxBytes, 'Byte budget cannot fit the minimum envelope.');
  const items: T[] = [];
  while (offset + items.length < rows.length && items.length < size) {
    const row = rows[offset + items.length];
    assert(row !== undefined);
    const trial = [...items, row];
    const state = offset + trial.length === rows.length ? 'complete' : 'paged';
    const mayContinue = trial.length < size && offset + trial.length < rows.length;
    if (Math.max(bytes(result(trial, state)), mayContinue ? bytes(result(trial, 'budget')) : 0) > maxBytes) {
      assert(items.length > 0, 'Byte budget cannot fit one item; refine scope/projection or increase the budget.');
      return result(items, 'budget');
    }
    items.push(row);
  }
  return result(items, offset + items.length === rows.length ? 'complete' : 'paged');
}

export interface TextHandle { revision: string; entryId: string }
export interface TextPreview {
  type: 'string' | 'text';
  preview: string;
  length: number;
  coverage: 'complete' | 'limited';
  handle: TextHandle;
}
export type ValueView = TextPreview | {
  type: 'ref'; nodeId: string; target: 'exists' | 'missing'; expansion: 'external';
};
export interface ListHandle { revision: string; nodeId: string; key: string }
export type FieldView =
  | { state: 'absent' }
  | { state: 'present'; entryId: string; value: ValueView }
  | { state: 'present'; entryId: string; type: 'list'; count: number;
    coverage: 'omitted'; reason: 'separate-collection'; handle: ListHandle };
export interface NodeView {
  id: string;
  kind: string;
  label: string;
  fields: Record<string, FieldView>;
  fieldsCoverage: { state: 'complete' | 'projection'; unrequestedCount: number };
}
export interface Selection { nodeId: string; path?: readonly string[] }
export interface TreeQuery {
  roots: readonly Selection[];
  depth: number;
  fields: readonly string[];
  followFields?: readonly string[];
  previewChars?: number;
  contextLimit?: number;
}
export interface Visit {
  root: number;
  nodeId: string;
  path: string[];
  via: { entryId: string; ownerId: string; field: string } | null;
  depth: number;
  status: 'expanded' | 'shared' | 'cycle' | 'missing';
  read: { revision: string; nodeId: string };
  node: NodeView | null;
  expansion: { state: 'traversal' | 'omitted' | 'terminal'; reason: string; edgeCount: number | null };
  context: { scope: 'selected-path' | 'node-only'; ancestors: { nodeId: string; label: string }[]; omitted: number } | null;
}
export function prefix(text: string, count: number): string {
  assert(Number.isSafeInteger(count) && count >= 0, 'Preview limit must be a nonnegative integer.');
  let end = Math.min(text.length, count);
  if (end > 0 && end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1] ?? '')
    && /[\uDC00-\uDFFF]/.test(text[end] ?? '')) end--;
  return text.slice(0, end);
}
function boundary(text: string, offset: number): void {
  assert(Number.isSafeInteger(offset) && offset >= 0 && offset <= text.length, 'Invalid UTF-16 offset.');
  assert(!(offset > 0 && offset < text.length && /[\uD800-\uDBFF]/.test(text[offset - 1] ?? '')
    && /[\uDC00-\uDFFF]/.test(text[offset] ?? '')), 'Offset splits a surrogate pair.');
}
const compareText = (a: string, b: string) => a < b ? -1 : a > b ? 1 : 0;

export class GraphSnapshot {
  readonly revision: string;
  readonly version: string;
  readonly rootId: string;
  private readonly image: Image;
  private readonly nodes: Map<string, NodeRow>;
  private readonly entries: Map<string, EntryRow>;

  constructor(version: string, rootId: string, image: Image) {
    assert(version.length > 0, 'Snapshot version is required.');
    this.version = version;
    this.rootId = rootId;
    this.image = structuredClone(image);
    this.image.nodes.sort((a, b) => compareText(a.id, b.id));
    this.image.entries.sort((a, b) => compareText(a.entry_id, b.entry_id));
    this.nodes = new Map(this.image.nodes.map((row) => [row.id, row]));
    this.entries = new Map(this.image.entries.map((row) => [row.entry_id, row]));
    assert.equal(this.nodes.size, this.image.nodes.length, 'Duplicate node identity.');
    assert.equal(this.entries.size, this.image.entries.length, 'Duplicate entry identity.');
    assert(this.nodes.has(rootId), 'Project root must exist.');
    const locations = new Set<string>();
    for (const row of this.image.entries) {
      assert(this.nodes.has(row.node_id), 'Entry owner must exist.');
      const location = JSON.stringify([row.node_id, row.field_key, row.pos]);
      assert(!locations.has(location), 'Duplicate entry location.');
      locations.add(location);
      assert(row.type === 'list' ? row.pos === '' && row.text_value === null && row.ref_id === null
        : row.type === 'ref' ? row.ref_id !== null && row.text_value === null
          : (row.type === 'text' || row.type === 'string') && row.text_value !== null && row.ref_id === null,
      'Invalid typed entry.');
    }
    for (const row of this.image.entries.filter((row) => row.pos !== '')) {
      assert(this.header(row.node_id, row.field_key)?.type === 'list', 'List item requires a list header.');
    }
    this.revision = digest({ version, rootId, image: this.image });
  }

  exportImage(): Image { return structuredClone(this.image); }
  node(id: string): NodeRow | undefined {
    const row = this.nodes.get(id);
    return row && { ...row };
  }
  entry(id: string): EntryRow | undefined {
    const row = this.entries.get(id);
    return row && { ...row };
  }
  owned(id: string): EntryRow[] {
    return this.image.entries.filter((row) => row.node_id === id).map((row) => ({ ...row }));
  }
  header(id: string, key: string): EntryRow | undefined {
    return this.owned(id).find((row) => row.field_key === key && row.pos === '');
  }
  listRows(id: string, key: string): EntryRow[] {
    assert(this.header(id, key)?.type === 'list', 'Requested field is not a present list.');
    return this.owned(id).filter((row) => row.field_key === key && row.pos !== '')
      .sort((a, b) => compareText(a.pos, b.pos));
  }
  label(id: string): string {
    const title = this.header(id, 'title');
    return title?.type === 'string' && title.text_value !== null ? prefix(title.text_value, 80) : id;
  }
  value(row: EntryRow, previewChars = 80): ValueView {
    assert(row.type !== 'list', 'List headers do not have scalar values.');
    if (row.type === 'ref') {
      assert(row.ref_id !== null);
      return { type: 'ref', nodeId: row.ref_id, target: this.nodes.has(row.ref_id) ? 'exists' : 'missing', expansion: 'external' };
    }
    assert(row.text_value !== null);
    const preview = prefix(row.text_value, previewChars);
    return {
      type: row.type, preview, length: row.text_value.length,
      coverage: preview.length === row.text_value.length ? 'complete' : 'limited',
      handle: { revision: this.revision, entryId: row.entry_id },
    };
  }
  project(id: string, fields: readonly string[], previewChars = 80): NodeView {
    const node = this.nodes.get(id);
    assert(node, 'Requested node is absent.');
    const headers = this.owned(id).filter((row) => row.pos === '');
    const selected = [...new Set(fields)].sort(compareText);
    const values: [string, FieldView][] = selected.map((key) => {
      const row = headers.find((row) => row.field_key === key);
      if (!row) return [key, { state: 'absent' }];
      if (row.type === 'list') return [key, {
        state: 'present', entryId: row.entry_id, type: 'list', count: this.listRows(id, key).length,
        coverage: 'omitted', reason: 'separate-collection', handle: { revision: this.revision, nodeId: id, key },
      }];
      return [key, { state: 'present', entryId: row.entry_id, value: this.value(row, previewChars) }];
    });
    const unrequestedCount = headers.filter((row) => !selected.includes(row.field_key)).length;
    return {
      ...node, label: this.label(id), fields: Object.fromEntries(values),
      fieldsCoverage: { state: unrequestedCount ? 'projection' : 'complete', unrequestedCount },
    };
  }
  list(id: string, key: string, limits: Limits = {}): Page<{ entryId: string; value: ValueView }> {
    assert(this.nodes.has(id), 'Requested node is absent.');
    return page({ id, key }, [this.revision], 'list-items',
      this.listRows(id, key).map((row) => ({ entryId: row.entry_id, value: this.value(row) })), limits);
  }
  text(handle: TextHandle, from = 0, to?: number, maxBytes = 16_384): {
    revision: string; entryId: string; from: number; to: number; total: number;
    text: string; coverage: 'complete' | 'slice';
  } {
    assert.equal(handle.revision, this.revision, 'Text handle belongs to another revision.');
    const row = this.entries.get(handle.entryId);
    assert(row && (row.type === 'text' || row.type === 'string') && row.text_value !== null, 'Text entry is absent.');
    const end = to ?? row.text_value.length;
    boundary(row.text_value, from);
    boundary(row.text_value, end);
    assert(from <= end, 'Text slice is reversed.');
    const result = {
      revision: this.revision, entryId: row.entry_id, from, to: end, total: row.text_value.length,
      text: row.text_value.slice(from, end), coverage: from === 0 && end === row.text_value.length ? 'complete' as const : 'slice' as const,
    };
    assert(Number.isSafeInteger(maxBytes) && maxBytes > 0 && bytes(result) <= maxBytes,
      'Text response exceeds byte budget; request a smaller slice.');
    return result;
  }
  edges(id: string, fields: readonly string[] = ['children']): EntryRow[] {
    return this.owned(id).filter((row) => fields.includes(row.field_key) && row.type === 'ref')
      .sort((a, b) => compareText(a.field_key, b.field_key) || compareText(a.pos, b.pos));
  }
  descendants(id: string): string[] {
    assert(this.nodes.has(id), 'Subtree root is absent.');
    const seen = new Set<string>();
    const pending = [id];
    while (pending.length) {
      const next = pending.pop();
      assert(next);
      if (seen.has(next) || !this.nodes.has(next)) continue;
      seen.add(next);
      for (const row of this.edges(next)) if (row.ref_id !== null) pending.push(row.ref_id);
    }
    return [...seen].sort(compareText);
  }
  tree(query: TreeQuery, limits: Limits = {}): Page<Visit> {
    assert(query.roots.length > 0, 'Select at least one root.');
    assert(Number.isSafeInteger(query.depth) && query.depth >= 0 && query.depth <= 64, 'Depth must be between 0 and 64.');
    const contextLimit = query.contextLimit ?? 3;
    assert(Number.isSafeInteger(contextLimit) && contextLimit >= 0, 'Context limit must be nonnegative.');
    const followFields = [...new Set(query.followFields ?? ['children'])].sort(compareText);
    const rows: Visit[] = [];
    const expanded = new Set<string>();
    query.roots.forEach((selection, root) => {
      const ancestors: { nodeId: string; label: string }[] = [];
      let current = this.rootId;
      if (selection.path !== undefined) {
        for (const entryId of selection.path) {
          const entry = this.entries.get(entryId);
          assert(entry?.node_id === current && entry.type === 'ref' && entry.field_key === 'children' && entry.ref_id !== null,
            'Selected path is not a hierarchy path from the project root.');
          ancestors.push({ nodeId: current, label: this.label(current) });
          current = entry.ref_id;
        }
        assert.equal(current, selection.nodeId, 'Selected path does not reach the requested node.');
      }
      const walk = (id: string, path: string[], depth: number, stack: Set<string>, via: Visit['via']) => {
        const node = this.nodes.get(id);
        const status = !node ? 'missing' : stack.has(id) ? 'cycle' : expanded.has(id) ? 'shared' : 'expanded';
        const edges = node ? this.edges(id, followFields) : [];
        rows.push({
          root, nodeId: id, path, via, depth, status, read: { revision: this.revision, nodeId: id },
          node: status === 'expanded' ? this.project(id, query.fields, query.previewChars) : null,
          expansion: {
            state: status !== 'expanded' ? 'terminal' : edges.length && depth === query.depth ? 'omitted' : 'traversal',
            reason: status !== 'expanded' ? status : edges.length && depth === query.depth ? 'depth-limit' : 'whole-traversal-pages',
            edgeCount: node ? edges.length : null,
          },
          context: depth === 0 ? {
            scope: selection.path === undefined ? 'node-only' : 'selected-path',
            ancestors: contextLimit ? ancestors.slice(-contextLimit) : [],
            omitted: Math.max(0, ancestors.length - contextLimit),
          } : null,
        });
        if (status !== 'expanded') return;
        expanded.add(id);
        if (depth === query.depth) return;
        const nextStack = new Set(stack).add(id);
        for (const edge of edges) {
          assert(edge.ref_id !== null);
          walk(edge.ref_id, [...path, edge.entry_id], depth + 1, nextStack,
            { entryId: edge.entry_id, ownerId: id, field: edge.field_key });
        }
      };
      walk(selection.nodeId, [...(selection.path ?? [])], 0, new Set(), null);
    });
    return page(query, [this.revision], 'whole-traversal', rows, limits);
  }
  search(rootId: string, literal: string, limits: Limits = {}): Page<{
    nodeId: string; label: string; entryId: string; key: string; from: number; to: number;
    snippet: string; text: TextHandle;
  }> {
    assert(literal.length > 0, 'Search literal must not be empty.');
    assert(!/[\uD800-\uDFFF]/.test(literal.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '')),
      'Search literal must not contain unpaired surrogates.');
    const rows = this.descendants(rootId).flatMap((nodeId) =>
      this.owned(nodeId).sort((a, b) => compareText(a.entry_id, b.entry_id)).flatMap((entry) => {
        if (entry.type !== 'text' && entry.type !== 'string') return [];
        assert(entry.text_value !== null);
        const matches = [];
        let from = entry.text_value.indexOf(literal);
        while (from >= 0) {
          const to = from + literal.length;
          let start = Math.max(0, from - 20);
          if (start > 0 && /[\uDC00-\uDFFF]/.test(entry.text_value[start] ?? '')
            && /[\uD800-\uDBFF]/.test(entry.text_value[start - 1] ?? '')) start--;
          matches.push({
            nodeId, label: this.label(nodeId), entryId: entry.entry_id, key: entry.field_key, from, to,
            snippet: prefix(entry.text_value.slice(start), 80),
            text: { revision: this.revision, entryId: entry.entry_id },
          });
          from = entry.text_value.indexOf(literal, to);
        }
        return matches;
      }));
    return page({ rootId, literal }, [this.revision], 'search-matches-not-children', rows, limits);
  }
}
