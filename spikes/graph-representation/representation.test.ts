import assert from 'node:assert/strict';
import { test } from 'node:test';
import jsonPatch from 'fast-json-patch';
import { GraphSnapshot, bytes, page, prefix } from './read.ts';
import type { Cursor, Limits, Page, TreeQuery } from './read.ts';
import { compare, comparisonPage, rawPatch } from './compare.ts';
import { fixtureImage, snapshots } from './fixture.ts';
import { clientComparison, openTextPair, renderAgent, renderJson } from './render.ts';

function collect<T>(read: (limits: Limits) => Page<T>, size = 2): T[] {
  const items: T[] = [];
  let cursor: Cursor | undefined;
  do {
    const result = read({ size, maxBytes: 100_000, ...(cursor ? { cursor } : {}) });
    items.push(...result.items);
    cursor = result.coverage.next ?? undefined;
  } while (cursor);
  return items;
}
const outline: TreeQuery = { roots: [{ nodeId: 'project' }], depth: 4, fields: ['title', 'children'] };

test('outlines, deep selected paths and node-only context distinguish occurrence identity', () => {
  const { before } = snapshots();
  const top = before.tree({ ...outline, depth: 0 });
  assert.equal(top.items.length, 1);
  assert.equal(top.items[0]?.expansion.state, 'omitted');
  assert.equal(top.items[0]?.expansion.reason, 'depth-limit');
  const selected = before.tree({
    roots: [{ nodeId: 'shared', path: ['project-act', 'act-arrival', 'arrival-shared'] }],
    depth: 1, fields: ['body'], contextLimit: 2,
  });
  assert.deepEqual(selected.items[0]?.context, {
    scope: 'selected-path', ancestors: [{ nodeId: 'act', label: 'Act One' }, { nodeId: 'arrival', label: 'Arrival' }], omitted: 1,
  });
  const other = before.tree({
    roots: [{ nodeId: 'shared', path: ['project-act', 'act-discovery', 'discovery-shared'] }],
    depth: 0, fields: [],
  });
  assert.notDeepEqual(other.items[0]?.path, selected.items[0]?.path);
  assert.equal(before.tree({ roots: [{ nodeId: 'shared' }], depth: 0, fields: [] }).items[0]?.context?.scope, 'node-only');
  assert.throws(() => before.tree({
    roots: [{ nodeId: 'shared', path: ['arrival-shared'] }], depth: 0, fields: [],
  }), /hierarchy path/);
});

test('absent fields, empty lists, unrequested fields and projected content are not interchangeable', () => {
  const { before } = snapshots();
  const node = before.project('empty', ['children', 'missing']);
  assert.deepEqual(node.fields.missing, { state: 'absent' });
  assert.equal(node.fieldsCoverage.state, 'projection');
  assert(!Object.hasOwn(node.fields, 'title'));
  const list = before.list('empty', 'children');
  assert.deepEqual(list.items, []);
  assert.equal(list.coverage.state, 'complete');
  const children = node.fields.children;
  assert(children && children.state === 'present' && 'type' in children);
  assert.equal(children.count, 0);
  assert.equal(children.coverage, 'omitted');
  assert.throws(() => before.list('empty', 'missing'), /present list/);
});

test('DAG occurrences stay distinct while shared content is expanded once; cycles and external refs are explicit', () => {
  const { before } = snapshots();
  const result = before.tree(outline, { size: 100, maxBytes: 100_000 });
  const shared = result.items.filter(({ nodeId }) => nodeId === 'shared');
  assert.equal(shared.length, 2);
  assert.deepEqual(shared.map(({ status }) => status), ['expanded', 'shared']);
  assert.notEqual(shared[0]?.via?.entryId, shared[1]?.via?.entryId);
  const external = before.project('shared', ['related']).fields.related;
  assert(external?.state === 'present' && 'value' in external && external.value.type === 'ref');
  assert.equal(external.value.expansion, 'external');
  const followed = before.tree({
    roots: [{ nodeId: 'arrival' }], depth: 6, fields: ['related'], followFields: ['children', 'related'],
  });
  assert(followed.items.some(({ nodeId, status }) => nodeId === 'arrival' && status === 'cycle'));
  const multiple = before.tree({
    roots: [{ nodeId: 'arrival' }, { nodeId: 'discovery' }], depth: 1, fields: ['title'],
  }, { size: 100, maxBytes: 100_000 });
  assert.deepEqual(multiple.items.filter(({ nodeId }) => nodeId === 'shared').map(({ root, status }) => [root, status]),
    [[0, 'expanded'], [1, 'shared']]);
});

test('missing targets differ from external existing targets and missing roots are reported', () => {
  const image = fixtureImage();
  image.entries.push({
    entry_id: 'broken-ref', node_id: 'shared', field_key: 'broken', pos: '', type: 'ref', text_value: null, ref_id: 'missing',
  });
  const graph = new GraphSnapshot('diagnostic', 'project', image);
  const field = graph.project('shared', ['broken']).fields.broken;
  assert(field?.state === 'present' && 'value' in field && field.value.type === 'ref');
  assert.equal(field.value.target, 'missing');
  assert.equal(graph.tree({ roots: [{ nodeId: 'missing' }], depth: 0, fields: [] }).items[0]?.status, 'missing');
  assert.throws(() => graph.project('missing', []), /absent/);
});

test('all traversal, child-list, search and diff pages collect exactly once at a pinned snapshot', () => {
  const { before, after } = snapshots();
  assert.deepEqual(collect((limits) => before.tree(outline, limits)),
    before.tree(outline, { size: 100, maxBytes: 100_000 }).items);
  assert.deepEqual(collect((limits) => before.list('discovery', 'children', limits)),
    before.list('discovery', 'children', { size: 100, maxBytes: 100_000 }).items);
  assert.deepEqual(collect((limits) => before.search('project', 'fog', limits)),
    before.search('project', 'fog', { size: 100, maxBytes: 100_000 }).items);
  const comparison = compare(before, after, {
    scope: { kind: 'subtree', rootId: 'project', membership: 'union' }, includeIncomingChildren: false,
  });
  assert.deepEqual(collect((limits) => comparisonPage(comparison, limits)), comparison.rows);
});

test('cursors reject changed revision, projection, scope and diff endpoints; old snapshots remain readable', () => {
  const { before, after } = snapshots();
  const cursor = before.tree(outline, { size: 1 }).coverage.next;
  assert(cursor);
  assert.throws(() => after.tree(outline, { cursor }), /revision\/query/);
  assert.throws(() => before.tree({ ...outline, fields: ['body'] }, { cursor }), /revision\/query/);
  assert.throws(() => before.list('discovery', 'children', { cursor }), /revision\/query/);
  assert(before.tree(outline, { cursor }).items.length > 0);
  const query = { scope: { kind: 'nodes' as const, ids: ['arrival', 'discovery'] }, includeIncomingChildren: false };
  const diff = compare(before, after, query);
  const diffCursor = comparisonPage(diff, { size: 1 }).coverage.next;
  assert(diffCursor);
  assert.throws(() => comparisonPage(compare(after, before, query), { cursor: diffCursor }), /revision\/query/);
});

test('byte budgets are enforced on the complete serialized envelope, including cutoff metadata', () => {
  const values = Array.from({ length: 5 }, (_, id) => ({ id, text: '"\\\n'.repeat(20) }));
  const one = page('budget', ['r1'], 'test', values, { size: 1, maxBytes: 100_000 });
  const threshold = bytes(one);
  const limited = page('budget', ['r1'], 'test', values, { size: 10, maxBytes: threshold + 1 });
  assert.equal(limited.coverage.state, 'budget');
  assert.equal(limited.items.length, 1);
  assert(bytes(limited) <= threshold + 1);
  assert(limited.coverage.next);
  assert.throws(() => page('budget', ['r1'], 'test', values, { maxBytes: 1 }), /minimum envelope/);
  assert.throws(() => page('budget', ['r1'], 'test', values, { maxBytes: threshold - 1 }), /one item/);
  for (let maxBytes = threshold + 1; maxBytes < threshold + 500; maxBytes++) {
    const result = page('budget', ['r1'], 'test', values, { size: 10, maxBytes });
    assert(bytes(result) <= maxBytes);
    JSON.parse(JSON.stringify(result));
  }
});

test('outline -> literal match -> deep prose navigation does not require full fragment output', () => {
  const { before } = snapshots();
  assert.equal(before.tree({ ...outline, depth: 1 }).items.length, 2);
  const match = before.search('arrival', 'Fog', { size: 1 }).items[0];
  assert(match);
  assert.equal(match.nodeId, 'arrival');
  assert.equal(before.text(match.text, match.from, match.to).text, 'Fog');
  assert.equal(before.search('empty', 'Fog').coverage.total, 0);
  assert.throws(() => before.search('project', ''), /must not be empty/);
});

test('prose previews and revision-bound retrieval never split surrogate pairs or silently truncate text', () => {
  const image = fixtureImage();
  const row = image.entries.find(({ entry_id }) => entry_id === 'arrival-body');
  assert(row);
  row.text_value = 'A😀B\nC';
  const graph = new GraphSnapshot('unicode', 'project', image);
  const value = graph.value(row, 2);
  assert(value.type === 'text');
  assert.equal(value.preview, 'A');
  assert.equal(value.coverage, 'limited');
  assert.equal(prefix('😀', 1), '');
  assert.equal(graph.text(value.handle, 1, 3).text, '😀');
  assert.throws(() => graph.text(value.handle, 1, 2), /surrogate/);
  assert.throws(() => graph.text(value.handle, 0, undefined, 1), /byte budget/);
  assert.throws(() => snapshots().before.text(value.handle), /another revision/);
  row.text_value = `😀${'x'.repeat(19)}needle`;
  const search = new GraphSnapshot('unicode-search', 'project', {
    ...image, entries: image.entries.map((entry) => entry.entry_id === row.entry_id ? row : entry),
  });
  assert.equal(search.search('arrival', 'needle').items[0]?.snippet, row.text_value);
  assert.throws(() => search.search('arrival', '\uDE00'), /unpaired surrogates/);
});

test('comparison observes identity-preserving moves and renames without claiming copy intent', () => {
  const { before, after } = snapshots();
  const comparison = compare(before, after, {
    scope: { kind: 'subtree', rootId: 'project', membership: 'union' }, includeIncomingChildren: false,
  });
  const body = comparison.rows.find((row) => row.kind === 'entry' && row.entryId === 'arrival-body');
  assert(body?.kind === 'entry' && body.before && body.after);
  assert.equal(body.before.location.field, 'body');
  assert.equal(body.after.location.field, 'prose');
  assert(body.valueChanged && body.locationChanged);
  const title = comparison.rows.find((row) => row.kind === 'entry' && row.entryId === 'arrival-title');
  assert(title?.kind === 'entry' && title.valueChanged && !title.locationChanged);
  const moved = comparison.rows.find((row) => row.kind === 'entry' && row.entryId === 'arrival-shared');
  assert(moved?.kind === 'entry' && moved.before && moved.after);
  assert.equal(moved.before.location.nodeId, 'arrival');
  assert.equal(moved.after.location.nodeId, 'discovery');
  assert(!moved.valueChanged && moved.locationChanged);
  const added = comparison.rows.find((row) => row.kind === 'entry' && row.entryId === 'new-reference');
  assert(added?.kind === 'entry' && added.observation === 'added');
  assert(!('copySource' in added));
});

test('leaving subtree is not node deletion; deleted labels and both locations survive scoped comparison', () => {
  const { before, after } = snapshots();
  const comparison = compare(before, after, {
    scope: { kind: 'subtree', rootId: 'arrival', membership: 'union' }, includeIncomingChildren: false,
  });
  assert(!comparison.rows.some((row) => row.kind === 'node' && row.nodeId === 'shared'));
  const gone = comparison.rows.find((row) => row.kind === 'node' && row.nodeId === 'doomed');
  assert(gone?.kind === 'node' && gone.before && gone.after === null);
  assert.equal(gone.before.label, 'An old note');
  const relocation = comparison.rows.find((row) => row.kind === 'entry' && row.entryId === 'arrival-shared');
  assert(relocation?.kind === 'entry' && relocation.before && relocation.after);
  assert.equal(relocation.before.location.label, 'Arrival');
  assert.equal(relocation.after.location.label, 'Discovery');
  const deletedRoot = compare(before, after, {
    scope: { kind: 'subtree', rootId: 'doomed', membership: 'union' }, includeIncomingChildren: true,
  });
  assert.deepEqual(deletedRoot.rootPresence, { before: true, after: false });
  assert.throws(() => compare(before, after, {
    scope: { kind: 'subtree', rootId: 'doomed', membership: 'after' }, includeIncomingChildren: false,
  }), /after membership/);
});

test('logical list order is separate from individual move explanations and ignores position-key maintenance', () => {
  const { before } = snapshots();
  const image = before.exportImage();
  for (const row of image.entries) if (row.node_id === 'discovery' && row.pos !== '') row.pos = `prefix-${row.pos}`;
  const maintained = new GraphSnapshot('maintenance', 'project', image);
  const query = { scope: { kind: 'nodes' as const, ids: ['discovery'] }, includeIncomingChildren: false };
  assert.deepEqual(compare(before, maintained, query).rows, []);
  assert(rawPatch(before, maintained).length > 0);
  const a = image.entries.find(({ entry_id }) => entry_id === 'extra00-ref');
  assert(a);
  a.pos = '00';
  const changed = compare(before, new GraphSnapshot('reordered', 'project', image), query);
  assert.equal(changed.rows.length, 1);
  assert.equal(changed.rows[0]?.kind, 'order');
  assert.equal(changed.rows[0]?.observation, 'order-changed');
});

test('incoming reference policy and fixed/union subtree membership are explicit', () => {
  const { before, after } = snapshots();
  const scope = { kind: 'nodes' as const, ids: ['shared'] };
  assert.deepEqual(compare(before, after, { scope, includeIncomingChildren: false }).rows, []);
  assert(compare(before, after, { scope, includeIncomingChildren: true }).rows.some((row) =>
    row.kind === 'entry' && row.entryId === 'arrival-shared'));
  const fixedAfter = compare(before, after, {
    scope: { kind: 'subtree', rootId: 'arrival', membership: 'after' }, includeIncomingChildren: false,
  });
  assert(!fixedAfter.selectedIds.includes('doomed'));
  const union = compare(before, after, {
    scope: { kind: 'subtree', rootId: 'arrival', membership: 'union' }, includeIncomingChildren: false,
  });
  assert(union.selectedIds.includes('doomed') && union.selectedIds.includes('shared'));
});

test('client text adapter and agent renderer use the same identities, coverage and historical prose', () => {
  const { before, after } = snapshots();
  const comparison = compare(before, after, {
    scope: { kind: 'subtree', rootId: 'project', membership: 'union' }, includeIncomingChildren: false,
  });
  const result = comparisonPage(comparison, { size: 100, maxBytes: 100_000 });
  const client = clientComparison(result);
  assert.deepEqual(client.coverage, result.coverage);
  assert.deepEqual(client.revisions, [before.revision, after.revision]);
  const pair = client.prose.find(({ entryId }) => entryId === 'arrival-body');
  assert(pair);
  const text = openTextPair(pair, before, after);
  assert(text.before?.includes('Fog at the door.'));
  assert(text.after?.includes('The door opens.'));
  assert.equal(pair.beforeLocation?.label, 'Arrival');
  assert.equal(pair.afterLocation?.label, 'Coming ashore');
  const agent = renderAgent(result, 100_000);
  for (const row of result.items) assert(agent.includes(JSON.stringify(row)));
  assert.deepEqual(JSON.parse(renderJson(result)), result);
  assert.throws(() => renderAgent(result, 1), /byte budget/);
  assert.throws(() => openTextPair(pair, before, after, 1), /byte budget/);
});

test('long prose edits outside the preview remain detectable and retrievable at both endpoints', () => {
  const { before } = snapshots();
  const image = before.exportImage();
  const text = image.entries.find(({ entry_id }) => entry_id === 'shared-body');
  assert(text?.text_value);
  text.text_value = text.text_value.slice(0, -6) + 'mist.\n';
  const after = new GraphSnapshot('long-edit', 'project', image);
  const comparison = compare(before, after, {
    scope: { kind: 'nodes', ids: ['shared'] }, includeIncomingChildren: false,
  });
  const row = comparison.rows[0];
  assert(row?.kind === 'entry' && row.before?.value.type === 'text' && row.after?.value.type === 'text');
  assert.equal(row.before.value.preview, row.after.value.preview);
  assert.equal(row.before.value.coverage, 'limited');
  assert(row.valueChanged);
  const client = clientComparison(comparisonPage(comparison));
  const pair = client.prose[0];
  assert(pair);
  const full = openTextPair(pair, before, after);
  assert.notEqual(full.before, full.after);
  assert.throws(() => openTextPair(pair, before, after, 500), /byte budget/);
  assert.equal(after.text(row.after.value.handle, text.text_value.length - 6).text, 'mist.\n');
});

test('node creation, kind changes and removed references are distinct endpoint facts', () => {
  const { before } = snapshots();
  const image = before.exportImage();
  image.nodes.push({ id: 'new-node', kind: 'beat' });
  const shared = image.nodes.find(({ id }) => id === 'shared');
  assert(shared);
  shared.kind = 'motif';
  image.entries = image.entries.filter(({ entry_id }) => entry_id !== 'discovery-shared');
  const after = new GraphSnapshot('structural', 'project', image);
  const rows = compare(before, after, {
    scope: { kind: 'nodes', ids: ['new-node', 'shared'] }, includeIncomingChildren: true,
  }).rows;
  assert(rows.some((row) => row.kind === 'node' && row.nodeId === 'new-node' && row.observation === 'added'));
  assert(rows.some((row) => row.kind === 'node' && row.nodeId === 'shared' && row.observation === 'kind-changed'));
  assert(!rows.some((row) => row.kind === 'node' && row.nodeId === 'shared' && row.after === null));
  assert(rows.some((row) => row.kind === 'entry' && row.entryId === 'discovery-shared' && row.observation === 'removed'));
});

test('net-zero intermediate edits do not invent history and raw JSON patch remains a faithful debug baseline', () => {
  const { before, after } = snapshots();
  const reverted = new GraphSnapshot('later-same-content', 'project', before.exportImage());
  assert.deepEqual(compare(before, reverted, {
    scope: { kind: 'nodes', ids: ['arrival'] }, includeIncomingChildren: false,
  }).rows, []);
  const normalize = (snapshot: GraphSnapshot) => {
    const image = snapshot.exportImage();
    return {
      nodes: Object.fromEntries(image.nodes.map((row) => [row.id, row])),
      entries: Object.fromEntries(image.entries.map((row) => [row.entry_id, row])),
    };
  };
  const patched = jsonPatch.applyPatch(normalize(before), rawPatch(before, after), true, false).newDocument;
  assert.deepEqual(patched, normalize(after));
});

test('snapshot copies protect revision-bound cursors from later caller mutations; invalid lists reject', () => {
  const image = fixtureImage();
  const graph = new GraphSnapshot('working-v1', 'project', image);
  image.entries.length = 0;
  const exported = graph.exportImage();
  exported.entries.length = 0;
  assert(graph.header('arrival', 'body'));
  const invalid = fixtureImage();
  invalid.entries = invalid.entries.filter(({ entry_id }) => entry_id !== 'arrival-children');
  assert.throws(() => new GraphSnapshot('invalid', 'project', invalid), /list header/);
});
