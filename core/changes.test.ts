import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { compareProjects, textDiff } from './changes.ts';
import { loadProject } from './files.ts';
import type { ProjectModel } from './project.ts';

const fixture = fileURLToPath(new URL('../fixtures/earnest', import.meta.url));
const sceneText = '25c96788-3df6-4aa7-a532-ccc5064303e8/text';
const scene = 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage';

function copy(model: ProjectModel): { document: any; texts: Map<string, string> } {
  return { document: structuredClone(model.document), texts: new Map(model.texts) };
}

test('textDiff produces unified hunks with two context lines and word changes', async () => {
  const base = await loadProject(fs.promises, fixture);
  const before = base.texts.get(sceneText)!;
  const after = before.replace('I didn’t think it polite', 'I didn’t think it proper');
  const result = textDiff(before, after);
  assert.equal(result.diff, [
    '@@ -10,5 +10,5 @@', ' ', ' LANE.', '-I didn’t think it polite to listen, sir.',
    '+I didn’t think it proper to listen, sir.', ' ', ' ALGERNON.',
  ].join('\n'));
  assert.deepEqual(result.words,
    [{ line: 12, before: 'I didn’t think it ', removed: 'polite', added: 'proper', after: ' to listen, sir.' }]);
});

test('textDiff separates distant changes into hunks, merges near ones, and handles insertions and deletions', () => {
  const lines = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}`);
  const before = lines(20).join('\n');
  const after = lines(20).map((line, i) => (i === 2 ? 'changed 3' : line))
    .filter((_, i) => i !== 14).concat('line 21').join('\n');
  assert.deepEqual(textDiff(before, after).diff.split('\n').filter((line) => line.startsWith('@@')),
    ['@@ -1,5 +1,5 @@', '@@ -13,5 +13,4 @@', '@@ -19,2 +18,3 @@']);
  const near = lines(20).map((line, i) => (i === 2 || i === 6 ? `changed ${i + 1}` : line)).join('\n');
  assert.deepEqual(textDiff(before, near).diff.split('\n').filter((line) => line.startsWith('@@')), ['@@ -1,9 +1,9 @@']);
  assert.equal(textDiff('', 'new').diff, '@@ -1,0 +1,1 @@\n+new');
  assert.equal(textDiff('same', 'same').diff, '');
  assert.deepEqual(textDiff('It is a lovely day.', 'It is a very lovely day indeed.').words, [
    { line: 1, before: 'It is a ', removed: '', added: 'very ', after: 'lovely day.' },
    { line: 1, before: 'It is a lovely day', removed: '', added: ' indeed', after: '.' },
  ]);
  assert.deepEqual(textDiff('one cat sat', 'one cats sat').words,
    [{ line: 1, before: 'one ', removed: 'cat', added: 'cats', after: ' sat' }]);
});

test('word changes give the newer line and cut context at whole words', () => {
  const lines = (count: number) => Array.from({ length: count }, (_, i) => `line ${i + 1}`);
  const after = lines(20).map((line, i) => (i === 2 ? 'line three' : i === 15 ? 'line sixteen' : line))
    .filter((_, i) => i !== 0).join('\n');
  assert.deepEqual(textDiff(lines(20).join('\n'), after).words.map(({ line, added }) => [line, added]),
    [[1, ''], [2, 'three'], [15, 'sixteen']]);
  const long = 'Gwendolen goes to the door. Lady Bracknell looks vaguely about as if she could not understand what the noise was';
  const words = textDiff(long, long.replace('vaguely', 'sharply')).words;
  assert.deepEqual(words.map(({ before, after }) => [before, after]),
    [[' door. Lady Bracknell looks ', ' about as if she could not ']]);
});

test('compareProjects reports node identity changes and field changes', async () => {
  const before = await loadProject(fs.promises, fixture);
  assert.deepEqual(compareProjects(before, before), []);
  const after = copy(before);
  const acts = after.document.script.acts;
  const [actI, actII] = acts;
  after.texts.set(actI.scenes[0].title.$text, 'I.1 - Cucumber Sandwiches');
  after.texts.set(sceneText, after.texts.get(sceneText)!.replace('polite', 'proper'));
  const moved = actI.scenes.splice(8, 1)[0];
  actII.scenes.unshift(moved);
  actI.scenes[1].$slug = 'i-2-the-cigarette-case';
  actI.scenes.splice(2, 2, actI.scenes[3], actI.scenes[2]);
  const removedBeat = actI.scenes[0].beats.pop();
  actI.scenes[0].beats.push({ $id: randomUUID(), $slug: 'a-new-beat', $type: 'beat', text: { $text: 'new' } });
  after.texts.set('new', 'A new beat.');
  const changes = compareProjects(before, after);
  const summary = changes.map((change) => [change.kind, change.address ?? change.to]);
  assert.deepEqual(summary, [
    ['fieldChanged', `${scene}/title`],
    ['textEdited', `${scene}/text`],
    ['added', `${scene}/beats/a-new-beat`],
    ['slugChanged', 'script/acts/act-i/scenes/i-2-the-cigarette-case'],
    ['reordered', 'script/acts/act-i/scenes/i-3-tea-with-lady-bracknell'],
    ['moved', 'script/acts/act-ii/scenes/i-9-packing-for-bunbury'],
    ['removed', `${scene}/beats/${removedBeat.$slug}`],
  ]);
  const move = changes.find((change) => change.kind === 'moved')!;
  assert.equal(move.from, 'script/acts/act-i/scenes/i-9-packing-for-bunbury');
  const added = changes.find((change) => change.kind === 'added')!;
  assert.deepEqual([added.type, added.preview], ['beat', 'A new beat.']);
  assert.deepEqual(changes.find((change) => change.kind === 'fieldChanged'),
    { kind: 'fieldChanged', $id: '25c96788-3df6-4aa7-a532-ccc5064303e8', address: `${scene}/title`,
      from: 'I.1 - Cucumber Sandwiches and Marriage', to: 'I.1 - Cucumber Sandwiches' });
  assert.deepEqual(compareProjects(before, after, 'script/acts/act-ii').map((change) => change.kind), ['moved']);
});

test('compareProjects reports fields that were added, removed, or renamed, and types', async () => {
  const before = await loadProject(fs.promises, fixture);
  const after = copy(before);
  const [first] = after.document.script.acts[0].scenes;
  const rename = (node: any, from: string, to: string) => { node[to] = node[from]; delete node[from]; };
  rename(first, 'text', 'draft');
  rename(first, 'beats', 'steps');
  const [moved] = first.steps.splice(0, 1);
  after.document.script.acts[0].scenes[1].beats.unshift(moved);
  first.$type = 'sketch';
  first.priority = 3;
  delete after.document.fragments;
  after.document.research = [];
  const summary = compareProjects(before, after).map(({ kind, address, from, to }) => [kind, ...(address ? [address] : []), ...(from !== undefined || to !== undefined ? [from, to] : [])]);
  assert.deepEqual(summary, [
    ['listRemoved', 'fragments'],
    ['listAdded', 'research'],
    ['typeChanged', scene, 'scene', 'sketch'],
    ['fieldRenamed', `${scene}/text`, `${scene}/draft`],
    ['fieldRenamed', `${scene}/beats`, `${scene}/steps`],
    ['fieldChanged', `${scene}/priority`, null, 3],
    ['moved', `${scene}/beats/${moved.$slug}`, `script/acts/act-i/scenes/i-2-the-cigarette-case-and-bunburying/beats/${moved.$slug}`],
  ]);
  // A renamed text that was also edited shows only the edit.
  after.texts.set(sceneText, after.texts.get(sceneText)!.replace('polite', 'proper'));
  const edited = compareProjects(before, after, `${scene}/draft`);
  assert.deepEqual(edited.map(({ kind }) => kind), ['fieldRenamed', 'textEdited']);
  assert.deepEqual((edited[1]!.words as any[]).map(({ removed, added }) => [removed, added]), [['polite', 'proper']]);
});
