import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeLayout, encodeLayout, legacyExample } from './layout.ts';

test('migrates stable IDs, replaces stale definitions, and repairs removed tab and group selections', () => {
  const { snapshot, removed, migrated } = decodeLayout(legacyExample);
  assert.equal(migrated, true);
  assert.deepEqual(removed, ['notes', 'retired']);
  assert.deepEqual(snapshot.panels, {
    outline: { id: 'outline', title: 'Outline', contentComponent: 'workspace' },
    draft: { id: 'draft', title: 'Draft', contentComponent: 'workspace' },
  });
  assert.equal(snapshot.activeGroup, '1');
  assert.deepEqual(snapshot.grid.root.data, [
    { type: 'leaf', size: 250, data: { id: '1', views: ['outline'], activeView: 'outline' } },
    { type: 'leaf', size: 500, data: { id: '2', views: ['draft'], activeView: 'draft' } },
  ]);
  assert.deepEqual(decodeLayout(encodeLayout(snapshot)), { snapshot, removed: [], migrated: false });
});

test('preserves group sizes, tab order and active selection for current snapshots', () => {
  const current = JSON.parse(encodeLayout(decodeLayout(legacyExample).snapshot));
  const draft = current.layout.grid.root.data[1].data;
  current.layout.panels.history = { id: 'history' };
  draft.views = ['history', 'draft'];
  draft.activeView = 'history';
  current.layout.activeGroup = '2';
  const { snapshot } = decodeLayout(JSON.stringify(current));
  assert.equal(snapshot.activeGroup, '2');
  assert.deepEqual(snapshot.grid.root.data, [
    { type: 'leaf', size: 250, data: { id: '1', views: ['outline'], activeView: 'outline' } },
    { type: 'leaf', size: 500, data: { id: '2', views: ['history', 'draft'], activeView: 'history' } },
  ]);
});

test('accepts a deliberately empty workspace, but rejects a snapshot with only retired panels', () => {
  const example = JSON.parse(legacyExample);
  example.layout.grid.root.data = [example.layout.grid.root.data[2]];
  example.layout.panels = { retired: { id: 'retired' } };
  assert.throws(() => decodeLayout(JSON.stringify(example)), /No known panels/);
  example.layout.grid.root.data = [];
  example.layout.panels = {};
  delete example.layout.activeGroup;
  assert.deepEqual(decodeLayout(JSON.stringify(example)).snapshot.grid.root.data, []);
});

test('rejects malformed JSON, future versions, and corrupt topology before restore', () => {
  assert.throws(() => decodeLayout('{'), SyntaxError);
  assert.throws(() => decodeLayout(' '.repeat(64_001)), /too large/);
  const example = JSON.parse(legacyExample);
  example.version = 3;
  assert.throws(() => decodeLayout(JSON.stringify(example)), /Unsupported layout version/);
  example.version = 1;
  const group = example.layout.grid.root.data[0];
  group.size = -1;
  assert.throws(() => decodeLayout(JSON.stringify(example)), /dimensions/);
  group.size = 250;
  group.data.views.push('ghost');
  assert.throws(() => decodeLayout(JSON.stringify(example)), /missing panel reference/);
  group.data.views = ['outline', 'outline'];
  assert.throws(() => decodeLayout(JSON.stringify(example)), /Duplicate/);
  group.data.views = ['outline'];
  example.layout.panels.draft = { id: 'draft' };
  assert.throws(() => decodeLayout(JSON.stringify(example)), /Duplicate panel after migration/);
});
