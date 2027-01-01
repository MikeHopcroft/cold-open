import assert from 'node:assert/strict';
import { test } from 'node:test';
import { beforeEdit, foldDue, versionDue } from './policy.ts';

const now = new Date('2027-01-01T12:00:00Z');
const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
const due = (first: number, last: number) =>
  versionDue({ versionAt: ago(600), firstEditAt: ago(first), lastEditAt: ago(last), edits: 2, added: 9, deleted: 0 }, now);

test('a version is due 5 minutes after the last edit, or 15 after the first', () => {
  assert.equal(due(0, 0), undefined);
  assert.equal(due(4.9, 4.9), undefined);
  assert.equal(due(5, 5), 'paused');
  assert.equal(due(14.9, 0), undefined);
  assert.equal(due(15, 0), 'writing');
  assert.equal(due(15, 4.9), 'writing');
  assert.equal(due(600, 30), 'paused', 'for example after the server was down');
});

test('a version comes before an edit that deletes 200 characters, however much it adds', () => {
  assert.equal(beforeEdit({ added: 5000, deleted: 199 }), undefined);
  assert.equal(beforeEdit({ added: 5000, deleted: 200 }), 'deleting');
});

test('a draft is folded once loading it means applying 10,000 edits', () => {
  assert.deepEqual([foldDue(9_999), foldDue(10_000)], [false, true]);
});
