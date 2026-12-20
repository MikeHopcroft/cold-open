import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mapAnchor } from './annotations.ts';

// "0123456789" with an anchor on "3456" (from 3 to 7).
const anchor = { range: { from: 3, to: 7 }, touched: false };
const map = (from: number, to: number, insert: string) => mapAnchor(anchor, [{ from, to, insert }], 10);

test('changes outside an anchor shift it without touching it', () => {
  assert.deepEqual(map(0, 1, 'ab'), { range: { from: 4, to: 8 }, touched: false });
  assert.deepEqual(map(8, 10, ''), anchor);
});

test('boundary insertions stay outside; strictly interior insertions join and touch', () => {
  assert.deepEqual(map(3, 3, 'xy'), { range: { from: 5, to: 9 }, touched: false });
  assert.deepEqual(map(7, 7, 'xy'), { range: { from: 3, to: 7 }, touched: false });
  assert.deepEqual(map(5, 5, 'xy'), { range: { from: 3, to: 9 }, touched: true });
});

test('partial replacement clips to the surviving original text and touches', () => {
  assert.deepEqual(map(1, 5, 'ab'), { range: { from: 3, to: 5 }, touched: true });
  assert.deepEqual(map(5, 9, 'ab'), { range: { from: 3, to: 5 }, touched: true });
  assert.deepEqual(map(4, 6, 'xyz'), { range: { from: 3, to: 8 }, touched: true });
});

test('replacing all of the anchored text detaches, even with identical text', () => {
  assert.deepEqual(map(3, 7, '3456'), { range: null, touched: true });
  assert.deepEqual(map(0, 10, '0123456789'), { range: null, touched: true });
  assert.deepEqual(mapAnchor(anchor, [{ from: 3, to: 5, insert: '' }, { from: 5, to: 7, insert: 'z' }], 10),
    { range: null, touched: true });
  assert.deepEqual(mapAnchor({ range: null, touched: true }, [{ from: 0, to: 1, insert: '' }], 10),
    { range: null, touched: true });
});
