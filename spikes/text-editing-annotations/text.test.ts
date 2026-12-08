import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { EditorState } from '@codemirror/state';
import {
  annotate, applyTextChanges, createDocument, editorChanges, normalizeText, replaceMatch, replaceMatches,
  resolve, searchText, undo,
} from './text.ts';
import type { Annotation, Receipt, TextChange, TextDocument } from './text.ts';

const identity = { viewId: 'test-document', version: 'v1' };

function anchored(text = 'one two three', from = 4, to = 7): TextDocument {
  return annotate(createDocument(text), 'v1', randomUUID(), { from, to }, 'Check this phrase').after;
}

function anchor(document: TextDocument): Annotation {
  assert(document.annotations[0]);
  return document.annotations[0];
}

test('boundary insertions stay outside; interior insertions are included and marked touched', () => {
  const document = anchored();
  const before = structuredClone(document);
  const boundaries = applyTextChanges(document, [
    { from: 4, to: 4, insert: '[' },
    { from: 7, to: 7, insert: ']' },
  ]);
  assert.equal(boundaries.after.text, 'one [two] three');
  assert.deepEqual(anchor(boundaries.after).range, { from: 5, to: 8 });
  assert.equal(anchor(boundaries.after).touched, false);
  const interior = applyTextChanges(document, [{ from: 5, to: 5, insert: '-' }]);
  assert.equal(interior.after.text, 'one t-wo three');
  assert.deepEqual(anchor(interior.after).range, { from: 4, to: 8 });
  assert.equal(anchor(interior.after).touched, true);
  assert.deepEqual(document, before);
});

test('outside edits shift anchors without marking their content touched or rewriting source evidence', () => {
  const document = anchored();
  const result = applyTextChanges(document, [{ from: 0, to: 3, insert: 'first' }]).after;
  assert.equal(result.text, 'first two three');
  assert.deepEqual(anchor(result).range, { from: 6, to: 9 });
  assert.equal(anchor(result).touched, false);
  assert.deepEqual(anchor(result).source, anchor(document).source);
  assert.notEqual(result.text, anchor(result).source.text, 'Document staleness differs from range touched state.');
});

test('partial deletion clips to surviving text and internal replacement retains a touched anchor', () => {
  const document = anchored('abcdefghij', 2, 8);
  const clipped = applyTextChanges(document, [{ from: 1, to: 4, insert: 'X' }]).after;
  assert.equal(clipped.text, 'aXefghij');
  assert.deepEqual(anchor(clipped).range, { from: 2, to: 6 });
  assert.equal(clipped.text.slice(2, 6), 'efgh');
  assert.equal(anchor(clipped).touched, true);
  const replaced = applyTextChanges(document, [{ from: 4, to: 6, insert: 'LONG' }]).after;
  assert.equal(replaced.text, 'abcdLONGghij');
  assert.deepEqual(anchor(replaced).range, { from: 2, to: 10 });
  assert.equal(anchor(replaced).touched, true);
});

test('full deletion and replacement detach without relocating to another equal quote', () => {
  const document = anchored('two and two', 0, 3);
  for (const insert of ['', 'new', 'two']) {
    const result = applyTextChanges(document, [{ from: 0, to: 3, insert }]).after;
    assert.equal(anchor(result).range, null);
    assert.equal(anchor(result).touched, true);
    assert.deepEqual(anchor(result).source, anchor(document).source);
  }
  const detached = applyTextChanges(document, [{ from: 0, to: 3, insert: '' }]).after;
  const later = applyTextChanges(detached, [{ from: 0, to: 0, insert: 'two' }]).after;
  assert.equal(anchor(later).range, null, 'A detached anchor does not reattach on later equal text.');
});

test('multiple original-coordinate deletions covering the annotation detach even when replacement text remains', () => {
  const document = anchored('abcdef', 1, 5);
  const result = applyTextChanges(document, [
    { from: 3, to: 5, insert: 'Y' },
    { from: 1, to: 3, insert: 'X' },
  ]).after;
  assert.equal(result.text, 'aXYf');
  assert.equal(anchor(result).range, null);
});

test('headless CodeMirror transactions and agent literal replacements produce identical text and anchors', () => {
  const document = anchored('Fog.\nFog.', 5, 8);
  const state = EditorState.create({ doc: document.text });
  const transaction = state.update({
    changes: [{ from: 0, to: 3, insert: 'Mist' }, { from: 5, to: 8, insert: 'Mist' }],
  });
  const editor = applyTextChanges(document, editorChanges(document, transaction));
  const found = searchText(identity, document, 'Fog');
  const agent = replaceMatches(identity, document, found, 'Mist', 2);
  assert.deepEqual(editor, agent);
  assert.equal(agent.after.text, transaction.newDoc.toString());
  assert.equal(anchor(agent.after).range, null);
});

test('all edits use original offsets and local inversion restores anchors, resolution, and source evidence', () => {
  const document = anchored();
  const original = resolve(document, anchor(document).id, true).after;
  const edit = applyTextChanges(original, [
    { from: 8, to: 13, insert: 'four' },
    { from: 4, to: 7, insert: 'second' },
    { from: 0, to: 0, insert: 'Start: ' },
  ]);
  assert.equal(edit.after.text, 'Start: one second four');
  assert.equal(anchor(edit.after).range, null);
  const reverted = undo(edit.after, edit);
  assert.deepEqual(reverted.after, original);
  assert.deepEqual(undo(reverted.after, reverted).after, edit.after, 'An inverse receipt can redo the local change.');
  const further = resolve(edit.after, anchor(edit.after).id, false).after;
  assert.throws(() => undo(further, edit), /does not match/);
});

test('annotation creation and resolution are locally invertible without text changes', () => {
  const document = createDocument('abc');
  const created = annotate(document, 'v1', randomUUID(), { from: 0, to: 2 }, 'A note');
  assert.deepEqual(undo(created.after, created).after, document);
  assert.throws(() => annotate(created.after, 'v1', anchor(created.after).id, { from: 1, to: 2 }, 'Duplicate'), /Duplicate/);
  assert.throws(() => resolve(document, randomUUID(), true), /does not exist/);
});

test('LF normalization and UTF-16 offsets agree with CodeMirror, including emoji and combining characters', () => {
  const document = createDocument('A\u{1F600}e\u0301\r\nB\rC');
  assert.equal(document.text, 'A\u{1F600}e\u0301\nB\nC');
  assert.equal(document.text.length, 9);
  const annotated = annotate(document, 'v1', randomUUID(), { from: 1, to: 3 }, 'Emoji').after;
  const transaction = EditorState.create({ doc: document.text }).update({
    changes: { from: 6, to: 7, insert: 'Z\r\nW' },
  });
  const manual = applyTextChanges(annotated, [{ from: 6, to: 7, insert: 'Z\r\nW' }]);
  const editor = applyTextChanges(annotated, editorChanges(annotated, transaction));
  assert.deepEqual(manual, editor);
  assert.equal(manual.after.text, 'A\u{1F600}e\u0301\nZ\nW\nC');
  assert.deepEqual(anchor(manual.after).range, { from: 1, to: 3 });
  assert.throws(() => applyTextChanges(document, [{ from: 2, to: 3, insert: 'x' }]), /surrogate pair/);
  assert.throws(() => normalizeText('\uD800'), /lone UTF-16/);
});

test('literal search finds non-overlapping matches across newlines and reports bounded coverage honestly', () => {
  const document = createDocument('Fog.\nFog.\nFog.');
  const limited = searchText(identity, document, 'Fog', 1);
  assert.equal(limited.total, 3);
  assert.equal(limited.matches.length, 1);
  assert.equal(limited.coverage, 'limited');
  assert.throws(() => replaceMatches(identity, document, limited, 'Mist', 3), /incomplete search/);
  const across = searchText(identity, document, '.\r\nF');
  assert.deepEqual(across.matches.map(({ from, to }) => ({ from, to })), [{ from: 3, to: 6 }, { from: 8, to: 11 }]);
  assert.equal(searchText(identity, createDocument('aaa'), 'aa').total, 1);
  assert.equal(searchText(identity, document, 'absent').total, 0);
  assert.throws(() => searchText(identity, document, ''), /nonempty/);
});

test('a newline-spanning replacement maps a newline-spanning anchor without introducing passage boundaries', () => {
  const document = anchored('red\nblue\nred', 1, 11);
  const found = searchText(identity, document, '\r\nblue\r\n');
  const agent = replaceMatches(identity, document, found, '\r\nnavy\r\n', 1);
  const transaction = EditorState.create({ doc: document.text }).update({
    changes: { from: 3, to: 9, insert: '\nnavy\n' },
  });
  assert.deepEqual(applyTextChanges(document, editorChanges(document, transaction)), agent);
  assert.equal(agent.after.text, 'red\nnavy\nred');
  assert.deepEqual(anchor(agent.after).range, { from: 1, to: 11 });
  assert.equal(agent.after.text.slice(1, 11), 'ed\nnavy\nre');
  assert.equal(anchor(agent.after).touched, true);
});

test('replacement requires explicit match selection or an exact expected count and rejects altered or stale results', () => {
  const document = createDocument('Fog and Fog');
  const result = searchText(identity, document, 'Fog');
  assert.throws(() => replaceMatches(identity, document, result, 'Mist', 1), /ambiguous/);
  const chosen = result.matches[1];
  assert(chosen);
  assert.equal(replaceMatch(identity, document, chosen, 'Mist').after.text, 'Fog and Mist');
  assert.throws(() => replaceMatch({ ...identity, version: 'v2' }, document, chosen, 'Mist'), /different view or version/);
  assert.throws(() => replaceMatch(identity, document, { ...chosen, text: 'fog' }, 'Mist'), /no longer agrees/);
  assert.throws(() => replaceMatches(identity, document, { ...result, matches: result.matches.slice(0, 1) }, 'Mist', 2),
    /do not match/);
});

test('invalid ranges and ambiguous overlapping changes reject without mutating the document', () => {
  const document = anchored();
  const original = structuredClone(document);
  const batches: TextChange[][] = [
    [{ from: -1, to: 0, insert: 'x' }],
    [{ from: 0, to: 99, insert: 'x' }],
    [{ from: 3, to: 2, insert: 'x' }],
    [{ from: 0.5, to: 1, insert: 'x' }],
    [{ from: 0, to: 4, insert: 'x' }, { from: 2, to: 5, insert: 'y' }],
    [{ from: 1, to: 1, insert: 'x' }, { from: 1, to: 1, insert: 'y' }],
    [],
  ];
  for (const changes of batches) {
    assert.throws(() => applyTextChanges(document, changes));
    assert.deepEqual(document, original);
  }
  const transaction = EditorState.create({ doc: 'different' }).update({ changes: { from: 0, insert: 'x' } });
  assert.throws(() => editorChanges(document, transaction), /different base document/);
});

test('text-only inversion is insufficient after deletion; a serialized receipt restores the exact anchor state', () => {
  const document = anchored();
  const edit = applyTextChanges(document, [{ from: 4, to: 7, insert: '' }]);
  const textOnly = applyTextChanges(edit.after, edit.inverse);
  assert.equal(textOnly.after.text, document.text);
  assert.equal(anchor(textOnly.after).range, null);
  const serialized: Receipt = JSON.parse(JSON.stringify(edit));
  assert.deepEqual(undo(edit.after, serialized).after, document);
});
