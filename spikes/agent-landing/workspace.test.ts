import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertValidProject } from '../../core/project.ts';
import { merge } from './merge.ts';
import type { Snapshot } from './merge.ts';
import { annotate, earnest, randomEdit, randomFrom, replace } from './test-support.ts';
import { fromProject, toProject, Workspace } from './workspace.ts';

/** Stage 4: an agent's workspace holds the same project as the draft, and gives back what the agent did. */

type Json = any;
const start = await earnest();
const [act] = (start.tree as Json).script.acts as Json[];
const [first, second] = act.scenes as Json[];
const lines: string = first.text.$text;
const scene = 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage';

const same = (actual: Snapshot, expected: Snapshot) => {
  const plain = ({ tree, texts, annotations }: Snapshot) => ({
    tree, texts: [...texts].sort(([a], [b]) => (a < b ? -1 : 1)), annotations: [...annotations].sort((a, b) => (a.id < b.id ? -1 : 1)),
  });
  assert.deepEqual(plain(actual), plain(expected));
};

test('a version becomes a valid project, and comes back the same', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const random = randomFrom(seed);
    let count = 0;
    let snapshot = start;
    for (let edit = 0; edit < 60; edit++) snapshot = randomEdit(snapshot, random, 'x', () => `x${count++}`);
    // The core needs real IDs, and a note on at least one character.
    const ids = new Map(snapshot.annotations.map(({ id }) => [id, crypto.randomUUID() as string]));
    const texts = new Map([...snapshot.texts].filter(([id]) => JSON.stringify(snapshot.tree).includes(id)));
    const annotations = snapshot.annotations.map((note) => {
      texts.set(`note-${ids.get(note.id)}`, snapshot.texts.get(note.body)!);
      return { ...note, id: ids.get(note.id)!, body: `note-${ids.get(note.id)}` };
    });
    snapshot = { tree: snapshot.tree, texts, annotations };
    const project = toProject(snapshot);
    assertValidProject(project);
    same(fromProject(project, snapshot, 'Agent'), snapshot);
  }
});

test('each kind of edit in a workspace comes back as a change that merges cleanly', async () => {
  const noted = annotate(annotate(start, lines, 'polite to listen', 'Too stiff?', crypto.randomUUID()), lines, 'forte', 'Italics?', crypto.randomUUID());
  const workspace = await Workspace.open(noted);
  const call = async (name: string, args: unknown) => {
    const result = await workspace.tools.call(name, args) as Json;
    assert.equal(result.error, undefined, JSON.stringify(result.error));
    return result;
  };
  const found = await call('outline', { address: 'annotations' });
  assert.deepEqual(found.entries.map((entry: Json) => entry.address), ['annotations/too-stiff', 'annotations/italics']);
  await call('edit', { operations: [
    { op: 'replaceText', field: `${scene}/text`, find: 'polite', replace: 'proper' },
    { op: 'setField', field: 'annotations/too-stiff/resolved', value: true },
    { op: 'remove', node: 'annotations/italics' },
    { op: 'annotate', field: `${scene}/text`, slug: 'check', body: 'Check this.', find: 'cucumber' },
    { op: 'retitle', node: scene, title: 'Tea' },
    { op: 'setField', field: 'script/characters/lane/description', value: 'Discreet.' },
    { op: 'move', node: scene, toCollection: 'script/acts/act-ii/scenes', atStart: true },
    { op: 'insert', collection: 'script/acts/act-i/scenes', atStart: true, value: { $slug: 'new', title: 'New', text: 'Rain.\nMore rain.', beats: [] } },
  ] });
  const result = await workspace.result('Agent');
  const merged = merge(noted, replace(noted, lines, 'luxuriously', 'sparsely'), result);
  assert.deepEqual(merged.conflicts, []);
  const { acts, characters } = (merged.tree as Json).script;
  assert.equal(acts[1].scenes[0].$id, first.$id);
  assert.equal(acts[0].scenes[1].$id, second.$id);
  assert.equal(acts[1].scenes[0].title.$text, first.title.$text, 'Texts keep their IDs.');
  assert.deepEqual([first.title.$text, acts[0].scenes[0].text.$text].map((id) => merged.texts.get(id)), ['Tea', 'Rain.\nMore rain.']);
  assert.equal(merged.texts.get(characters.find((node: Json) => node.$slug === 'lane').description.$text), 'Discreet.');
  assert.match(merged.texts.get(lines)!, /sparsely[^]*proper to listen/);
  assert.deepEqual(merged.annotations.map(({ author, range, resolved, body, quote }) =>
    [author, merged.texts.get(lines)!.slice(range!.from, range!.to), quote, resolved, merged.texts.get(body)]),
  [['Ana', 'proper to listen', 'polite to listen', true, 'Too stiff?'], ['Agent', 'cucumber', 'cucumber', false, 'Check this.']]);
});
