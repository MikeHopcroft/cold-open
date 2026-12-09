import assert from 'node:assert/strict';
import jsonPatch from 'fast-json-patch';
import { GraphSnapshot, page } from './read.ts';
import type { EntryRow, Limits, ListHandle, NodeView, Page, ValueView } from './read.ts';

export type ComparisonScope =
  | { kind: 'nodes'; ids: readonly string[] }
  | { kind: 'subtree'; rootId: string; membership: 'before' | 'after' | 'union' };
export interface ComparisonQuery { scope: ComparisonScope; includeIncomingChildren: boolean }
export interface Location { nodeId: string; field: string; label: string }
export interface EntryView {
  entryId: string;
  role: 'field' | 'occurrence';
  location: Location;
  value: ValueView | { type: 'list'; count: number; handle: ListHandle };
}
export type Difference =
  | { kind: 'node'; nodeId: string; before: Pick<NodeView, 'id' | 'kind' | 'label'> | null;
    after: Pick<NodeView, 'id' | 'kind' | 'label'> | null; observation: 'added' | 'removed' | 'kind-changed' }
  | { kind: 'entry'; entryId: string; before: EntryView | null; after: EntryView | null;
    observation: 'added' | 'removed' | 'changed'; valueChanged: boolean; locationChanged: boolean }
  | { kind: 'order'; entryId: string; before: ListOrder; after: ListOrder; observation: 'order-changed' };
export interface ListOrder {
  location: Location;
  preview: string[];
  total: number;
  coverage: 'complete' | 'limited';
  handle: ListHandle;
}
export interface Comparison {
  before: GraphSnapshot;
  after: GraphSnapshot;
  query: ComparisonQuery;
  selectedIds: string[];
  rootPresence: { before: boolean; after: boolean } | null;
  rows: Difference[];
}
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
function entryView(snapshot: GraphSnapshot, row: EntryRow): EntryView {
  return {
    entryId: row.entry_id, role: row.pos === '' ? 'field' : 'occurrence',
    location: { nodeId: row.node_id, field: row.field_key, label: snapshot.label(row.node_id) },
    value: row.type === 'list' ? {
      type: 'list', count: snapshot.listRows(row.node_id, row.field_key).length,
      handle: { revision: snapshot.revision, nodeId: row.node_id, key: row.field_key },
    } : snapshot.value(row),
  };
}
function order(snapshot: GraphSnapshot, row: EntryRow): ListOrder {
  const ids = snapshot.listRows(row.node_id, row.field_key).map(({ entry_id }) => entry_id);
  return {
    location: { nodeId: row.node_id, field: row.field_key, label: snapshot.label(row.node_id) },
    preview: ids.slice(0, 4), total: ids.length, coverage: ids.length > 4 ? 'limited' : 'complete',
    handle: { revision: snapshot.revision, nodeId: row.node_id, key: row.field_key },
  };
}
export function compare(before: GraphSnapshot, after: GraphSnapshot, query: ComparisonQuery): Comparison {
  const scope = query.scope;
  let selectedIds: string[];
  let rootPresence: Comparison['rootPresence'] = null;
  if (scope.kind === 'nodes') {
    assert(scope.ids.length > 0, 'Select at least one node for comparison.');
    selectedIds = [...new Set(scope.ids)].sort();
  } else {
    rootPresence = { before: before.node(scope.rootId) !== undefined, after: after.node(scope.rootId) !== undefined };
    assert(rootPresence.before || rootPresence.after, 'Comparison subtree root is absent at both endpoints.');
    if (scope.membership === 'before') assert(rootPresence.before, 'Root is absent at the before membership revision.');
    if (scope.membership === 'after') assert(rootPresence.after, 'Root is absent at the after membership revision.');
    selectedIds = [...new Set([
      ...(scope.membership !== 'after' && rootPresence.before ? before.descendants(scope.rootId) : []),
      ...(scope.membership !== 'before' && rootPresence.after ? after.descendants(scope.rootId) : []),
    ])].sort();
  }
  const selected = new Set(selectedIds);
  const rows: Difference[] = [];
  for (const id of selectedIds) {
    const a = before.node(id);
    const b = after.node(id);
    if (!equal(a, b)) {
      rows.push({
        kind: 'node', nodeId: id,
        before: a ? { ...a, label: before.label(id) } : null,
        after: b ? { ...b, label: after.label(id) } : null,
        observation: !a ? 'added' : !b ? 'removed' : 'kind-changed',
      });
    }
  }
  const inScope = (row: EntryRow) => selected.has(row.node_id)
    || (query.includeIncomingChildren && row.type === 'ref' && row.field_key === 'children'
      && row.ref_id !== null && selected.has(row.ref_id));
  const aRows = before.exportImage().entries;
  const bRows = after.exportImage().entries;
  const ids = [...new Set([...aRows.filter(inScope), ...bRows.filter(inScope)].map(({ entry_id }) => entry_id))].sort();
  for (const id of ids) {
    const a = before.entry(id);
    const b = after.entry(id);
    const valueChanged = !a || !b || a.type !== b.type || a.text_value !== b.text_value || a.ref_id !== b.ref_id;
    const locationChanged = !a || !b || a.node_id !== b.node_id || a.field_key !== b.field_key
      || (a.pos === '') !== (b.pos === '');
    if (valueChanged || locationChanged) {
      rows.push({
        kind: 'entry', entryId: id, before: a ? entryView(before, a) : null, after: b ? entryView(after, b) : null,
        observation: !a ? 'added' : !b ? 'removed' : 'changed', valueChanged, locationChanged,
      });
    }
    if (a?.type === 'list' && b?.type === 'list') {
      const oldOrder = before.listRows(a.node_id, a.field_key).map(({ entry_id }) => entry_id);
      const newOrder = after.listRows(b.node_id, b.field_key).map(({ entry_id }) => entry_id);
      if (!equal(oldOrder, newOrder)) rows.push({
        kind: 'order', entryId: id, before: order(before, a), after: order(after, b), observation: 'order-changed',
      });
    }
  }
  return { before, after, query, selectedIds, rootPresence, rows };
}
export function comparisonPage(comparison: Comparison, limits: Limits = {}): Page<Difference> {
  return page({ ...comparison.query, rootPresence: comparison.rootPresence },
    [comparison.before.revision, comparison.after.revision], 'net-endpoint-differences', comparison.rows, limits);
}
export function rawPatch(before: GraphSnapshot, after: GraphSnapshot): ReturnType<typeof jsonPatch.compare> {
  const normalize = (snapshot: GraphSnapshot) => {
    const image = snapshot.exportImage();
    return {
      nodes: Object.fromEntries(image.nodes.map((row) => [row.id, row])),
      entries: Object.fromEntries(image.entries.map((row) => [row.entry_id, row])),
    };
  };
  return jsonPatch.compare(normalize(before), normalize(after));
}
