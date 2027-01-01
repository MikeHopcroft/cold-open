import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mergeText, visibleChanges } from './textmerge.ts';

const text = 'Today Lane arranges the afternoon tea on the table, and after the music has ceased, Algernon enters the room.';

test('a visible change is whole words, with 40 characters on each side', () => {
  const now = text.replace('table', 'tablet');
  const at = text.indexOf('table');
  assert.deepEqual(visibleChanges(text, now), [{
    before: text.slice(at - 40, at), removed: 'table', added: 'tablet', after: text.slice(at + 5, at + 45),
  }]);
  assert.deepEqual(visibleChanges('Tea.', 'Cake.'), [{ before: '', removed: 'Tea', added: 'Cake', after: '.' }]);
  assert.deepEqual(visibleChanges(text, text), []);
});

test('visible changes with fewer than three words between them are shown as one', () => {
  const shown = (now: string) => visibleChanges(text, now, 5).map(({ removed, added }) => [removed, added]);
  assert.deepEqual(shown(text.replace('arranges', 'sets').replace('tea', 'cake')), [['arranges the afternoon tea', 'sets the afternoon cake']]);
  assert.deepEqual(shown(text.replace('arranges', 'sets').replace('table', 'desk')), [['arranges', 'sets'], ['table', 'desk']]);
});

test('changes in different paragraphs stay separate, however close they are', () => {
  const [base, draft] = ['It rained.\n\nLane hums.', 'It poured.\n\nAlgy hums.'];
  assert.deepEqual(visibleChanges(base, draft).map(({ removed }) => removed), ['rained', 'Lane']);
  const merged = mergeText(base, draft, 'It snowed.\n\nLane hums.');
  assert.deepEqual([merged.text, merged.conflicts.map((conflict) => conflict.base)], [draft, ['rained']]);
});
