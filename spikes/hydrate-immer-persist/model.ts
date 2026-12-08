import assert from 'node:assert/strict';
import type { Immutable } from 'immer';

export type Value =
  | { type: 'string' | 'text'; value: string }
  | { type: 'ref'; nodeId: string };

export interface ListItem {
  itemId: string;
  value: Value;
}

export type Field = Value | { type: 'list'; items: ListItem[] };

export interface StoryNode {
  kind: string;
  fields: Record<string, Field>;
}

export interface StoryState {
  rootId: string;
  nodes: Record<string, StoryNode>;
}

export interface NodeRow {
  id: string;
  kind: string;
}

export interface EntryRow {
  entry_id: string;
  node_id: string;
  field_key: string;
  pos: string;
  type: 'string' | 'text' | 'ref' | 'list';
  text_value: string | null;
  ref_id: string | null;
}

export interface Image {
  nodes: NodeRow[];
  entries: EntryRow[];
}

export interface Snapshot {
  database: string;
  branch: string;
  head: string;
  state: Immutable<StoryState>;
  storage: Immutable<Image>;
}

export function canonicalJson(value: unknown): string {
  const sort = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(sort);
    if (item !== null && typeof item === 'object') {
      return Object.fromEntries(
        Object.entries(item).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
          .map(([key, child]) => [key, sort(child)]),
      );
    }
    return item;
  };
  const json = JSON.stringify(sort(value), null, 2);
  assert(json !== undefined, 'Snapshot must be JSON serializable.');
  return `${json}\n`;
}

export function validateId(id: string): void {
  assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, 'Expected a UUID.');
}

export function validateState(state: Immutable<StoryState>): void {
  const seen = new WeakSet<object>();
  const claim = (object: object) => {
    assert(!seen.has(object), 'Immer state must not contain native shared objects or cycles.');
    seen.add(object);
  };
  claim(state);
  claim(state.nodes);
  const itemIds = new Set<string>();
  const roots: string[] = [];
  const checkValue = (value: Immutable<Value>) => {
    claim(value);
    if (value.type === 'ref') {
      assert(Object.hasOwn(state.nodes, value.nodeId), `Dangling reference: ${value.nodeId}`);
    } else {
      assert(value.type === 'string' || value.type === 'text', 'Unsupported value type.');
      assert.equal(typeof value.value, 'string', 'Expected a string payload.');
    }
  };
  for (const [id, node] of Object.entries(state.nodes)) {
    validateId(id);
    claim(node);
    claim(node.fields);
    assert(node.kind.length > 0 && node.kind.length <= 32, 'Invalid node kind.');
    if (node.kind === '$project') roots.push(id);
    for (const [key, field] of Object.entries(node.fields)) {
      assert([...key].length > 0 && [...key].length <= 128 && !key.startsWith('$'), 'Invalid field key.');
      if (field.type === 'list') {
        claim(field);
        claim(field.items);
        for (const item of field.items) {
          claim(item);
          validateId(item.itemId);
          assert(!itemIds.has(item.itemId), 'An entry id cannot occur more than once.');
          itemIds.add(item.itemId);
          checkValue(item.value);
        }
      } else {
        checkValue(field);
      }
      if (key === 'children') {
        assert(field.type === 'list', 'Children must be a reference list.');
        assert(field.items.every((item) => item.value.type === 'ref'), 'Children must contain references.');
      }
    }
  }
  assert.deepEqual(roots, [state.rootId], 'Expected exactly one project root.');
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (id: string) => {
    assert(!visiting.has(id), 'Children must not contain a cycle.');
    if (visited.has(id)) return;
    visiting.add(id);
    const field = state.nodes[id]?.fields.children;
    if (field?.type === 'list') {
      for (const item of field.items) {
        assert(item.value.type === 'ref');
        visit(item.value.nodeId);
      }
    }
    visiting.delete(id);
    visited.add(id);
  };
  for (const id of Object.keys(state.nodes)) visit(id);
}

function rowValue(row: Immutable<EntryRow>): Value {
  if (row.type === 'ref') {
    assert(row.ref_id !== null && row.text_value === null, 'Invalid reference row.');
    return { type: 'ref', nodeId: row.ref_id };
  }
  assert(row.type === 'string' || row.type === 'text', 'Expected a scalar value.');
  assert(row.text_value !== null && row.ref_id === null, 'Invalid text row.');
  return { type: row.type, value: row.text_value };
}

export function stateFromRows(image: Immutable<Image>): StoryState {
  const nodes = new Map<string, StoryNode>();
  const fields = new Map<string, Map<string, Field>>();
  const ids = new Set<string>();
  const locations = new Set<string>();
  for (const row of image.nodes) {
    assert(!nodes.has(row.id), 'Duplicate node id.');
    nodes.set(row.id, { kind: row.kind, fields: {} });
    fields.set(row.id, new Map());
  }
  for (const row of image.entries) {
    validateId(row.entry_id);
    assert(!ids.has(row.entry_id), 'Duplicate entry id.');
    ids.add(row.entry_id);
    const location = JSON.stringify([row.node_id, row.field_key, row.pos]);
    assert(!locations.has(location), 'Duplicate entry location.');
    locations.add(location);
    assert(row.pos.length <= 64, 'Position key is too long.');
    const owner = fields.get(row.node_id);
    assert(owner, 'Field owner must exist.');
    if (row.pos === '') {
      if (row.type === 'list') {
        assert(row.text_value === null && row.ref_id === null, 'Invalid list header.');
        owner.set(row.field_key, { type: 'list', items: [] });
      } else {
        owner.set(row.field_key, rowValue(row));
      }
    }
  }
  const items = image.entries.filter((row) => row.pos !== '').toSorted((a, b) =>
    a.pos < b.pos ? -1 : a.pos > b.pos ? 1 : 0,
  );
  for (const row of items) {
    const field = fields.get(row.node_id)?.get(row.field_key);
    assert(field?.type === 'list', 'List item requires a list header.');
    field.items.push({ itemId: row.entry_id, value: rowValue(row) });
  }
  for (const [id, node] of nodes) {
    const entries = fields.get(id);
    assert(entries);
    node.fields = Object.fromEntries(entries);
  }
  const roots = image.nodes.filter((node) => node.kind === '$project');
  assert.equal(roots.length, 1, 'Expected exactly one project root.');
  assert(roots[0]);
  const state = { rootId: roots[0].id, nodes: Object.fromEntries(nodes) };
  validateState(state);
  return state;
}
