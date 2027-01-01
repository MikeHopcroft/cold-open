import assert from 'node:assert/strict';
import { test } from 'node:test';
import { annotate, assertValidDraft, check, earnest, looseEdit, looseTree, randomEdit, randomFrom, replace, restructure, slips, withUniqueWords } from '../tests/support/merge.ts';
import { merge, treeChanges } from './merge.ts';
import type { Conflict, Merged, Node, Snapshot } from './merge.ts';
import { textsWithin } from './project.ts';
import { mergeText } from './textmerge.ts';

const base = await earnest();
const rounds = Number(process.env.ROUNDS ?? 300);
type Json = any;
const script = (snapshot: Snapshot): Json => (snapshot.tree as Json).script;
const act = (index: number, snapshot = base): Json => script(snapshot).acts[index];
const [scene, next] = act(0).scenes as Json[];
const lines: string = scene.text.$text;
const line = 'I didn’t think it polite to listen, sir.';
/** Only two scenes, so that random edits often meet. */
const small = [act(1), act(2), ...act(0).scenes.slice(2), ...script(base).characters.slice(2)]
  .reduce<Snapshot>((snapshot, { $id: node }: Node) => restructure(snapshot, { op: 'remove', node }), base);
const ids = (nodes: Node[]) => nodes.map((node) => node.$id);
const order = (snapshot: Snapshot, index: number) => ids(act(index, snapshot).scenes);

function mergeChecked(from: Snapshot, draft: Snapshot, incoming: Snapshot): Merged {
  const merged = merge(from, draft, incoming);
  assertValidDraft(merged.tree, (text) => merged.texts.get(text)!);
  return merged;
}
const kinds = ({ conflicts }: Merged) => conflicts.map(({ kind }) => kind);
const wordsAt = (snapshot: Snapshot, index = 0) => {
  const { text, range } = snapshot.annotations[index]!;
  return range && snapshot.texts.get(text)!.slice(range.from, range.to);
};
const same = (actual: Snapshot, expected: Snapshot) => {
  assert.deepEqual(actual.tree, expected.tree);
  for (const id of textsWithin(expected.tree)) assert.equal(actual.texts.get(id), expected.texts.get(id));
  const sorted = ({ annotations }: Snapshot) => [...annotations].sort((a, b) => (a.id < b.id ? -1 : 1));
  assert.deepEqual(sorted(actual), sorted(expected));
};

test('changes to different words of one speech are combined', () => {
  const merged = mergeChecked(base, replace(base, lines, 'luxuriously', 'sparsely'), replace(base, lines, line, line.replace('polite', 'proper')));
  assert.match(merged.texts.get(lines)!, /sparsely and artistically[^]*think it proper to listen/);
  assert.deepEqual(merged.conflicts, []);
  assert.deepEqual(merged.combined, [lines]);
});

test('the same words changed twice keep the draft\'s, and report the other', () => {
  const merged = mergeChecked(base, replace(base, lines, line, line.replace('polite', 'proper')),
    replace(base, lines, line, 'I make a point of never listening, sir.'));
  assert.match(merged.texts.get(lines)!, /think it proper to listen, sir\./);
  assert.doesNotMatch(merged.texts.get(lines)!, /point of never/);
  const [conflict] = merged.conflicts as Extract<Conflict, { kind: 'text' }>[];
  assert.match(conflict!.parts[0]!.incoming, /point of never/);
  assert.equal(merged.texts.get(lines)!.indexOf(conflict!.parts[0]!.draft, conflict!.parts[0]!.at), conflict!.parts[0]!.at);
});

test('an agent rewrites a scene while an author moves and retitles it', () => {
  const agent = replace(base, lines, line, 'I heard nothing, sir.');
  const moved = restructure(base, { op: 'move', node: scene.$id, to: { parent: act(1).$id, field: 'scenes', after: null } });
  const draft = replace(moved, scene.title.$text, base.texts.get(scene.title.$text)!, 'Tea');
  const merged = mergeChecked(base, draft, agent);
  assert.equal(order(merged, 1)[0], scene.$id);
  assert.equal(merged.texts.get(scene.title.$text), 'Tea');
  assert.match(merged.texts.get(lines)!, /I heard nothing, sir/);
  assert.deepEqual(merged.conflicts, []);
});

test('new scenes stay together, and next to the scene they followed', () => {
  const insert = (snapshot: Snapshot, after: string, title: string) =>
    restructure(snapshot, { op: 'insert', to: { parent: act(0).$id, field: 'scenes', after }, texts: { title } });
  const newest = (snapshot: Snapshot, from: Snapshot) => order(snapshot, 0).find((id) => !order(from, 0).includes(id))!;
  const first = insert(base, scene.$id, 'Agent one');
  const second = insert(first, newest(first, base), 'Agent two');
  const draft = restructure(insert(base, next.$id, 'Author'), { op: 'move', node: next.$id, to: { parent: act(0).$id, field: 'scenes', after: null } });
  const merged = mergeChecked(base, draft, second);
  assert.deepEqual(order(merged, 0).slice(0, 5), [next.$id, scene.$id, newest(first, base), newest(second, first), newest(draft, base)]);
  assert.deepEqual(merged.conflicts, []);
});

test('a scene that both added with the same slug keeps the draft\'s slug', () => {
  const insert = (after: string | null) => restructure(base, { op: 'insert', to: { parent: act(0).$id, field: 'scenes', after }, texts: { title: 'A quiet moment' } });
  const added = (snapshot: Snapshot) => order(snapshot, 0).find((id) => !order(base, 0).includes(id))!;
  for (const [draft, agent] of [[insert(null), insert(next.$id)], [insert(next.$id), insert(null)]] as const) {
    const merged = mergeChecked(base, draft, agent);
    const slugs = Object.fromEntries((act(0, merged).scenes as Node[]).map((node) => [node.$id, node.$slug]));
    assert.equal(slugs[added(draft)], 'a-quiet-moment');
    assert.equal(slugs[added(agent)], 'a-quiet-moment-2');
  }
});

test('both move the same scene', () => {
  const move = (parent: string, after: string | null) => restructure(base, { op: 'move', node: scene.$id, to: { parent, field: 'scenes', after } });
  const [second, third] = [move(act(1).$id, null), move(act(2).$id, null)];
  const merged = mergeChecked(base, second, third);
  assert.equal(order(merged, 1)[0], scene.$id);
  assert(!order(merged, 2).includes(scene.$id));
  assert.deepEqual(merged.conflicts, [{ kind: 'moved', node: scene.$id }]);
  assert.deepEqual(kinds(mergeChecked(base, second, second)), []);
});

test('one deletes a scene that the other changed', () => {
  const remove = restructure(base, { op: 'remove', node: scene.$id });
  const edit = replace(base, scene.beats[0].text.$text, base.texts.get(scene.beats[0].text.$text)!, 'Lane hums.');
  const kept = mergeChecked(base, edit, remove);
  assert.equal(order(kept, 0)[0], scene.$id);
  assert.deepEqual(kept.conflicts, [{ kind: 'kept', node: scene.$id }]);
  const deleted = mergeChecked(base, remove, edit);
  assert(!order(deleted, 0).includes(scene.$id));
  assert.deepEqual(deleted.conflicts, [{ kind: 'deleted', node: scene.$id }]);
  assert.deepEqual(kinds(mergeChecked(base, base, remove)), []);
  const trimmed = restructure(base, { op: 'remove', node: scene.beats[0].$id });
  assert.deepEqual(mergeChecked(base, trimmed, remove).conflicts, [{ kind: 'kept', node: scene.$id }]);
});

test('deleting an act keeps a scene that was moved out of it, and any that was moved in', () => {
  const remove = (snapshot: Snapshot) => restructure(snapshot, { op: 'remove', node: act(0).$id });
  const move = (node: string, to: number) => restructure(base, { op: 'move', node, to: { parent: act(to).$id, field: 'scenes', after: null } });
  const out = mergeChecked(base, move(scene.$id, 1), remove(base));
  assert.equal(script(out).acts.length, 2);
  assert.equal(order(out, 0)[0], scene.$id);
  assert.deepEqual(out.conflicts, [{ kind: 'kept', node: scene.$id }]);
  const into = mergeChecked(base, move(act(1).scenes[0].$id, 0), remove(base));
  assert.equal(script(into).acts.length, 3);
  assert.deepEqual(into.conflicts, [{ kind: 'kept', node: act(0).$id }]);
  const lost = mergeChecked(base, remove(base), move(act(1).scenes[0].$id, 0));
  assert.equal(order(lost, 0)[0], act(1).scenes[0].$id);
  assert.deepEqual(lost.conflicts, [{ kind: 'moved', node: act(1).scenes[0].$id }]);
});

test('notes stay on their words, whoever wrote them and whoever edits', () => {
  const [noted, agent] = [annotate(base, lines, 'polite to listen', 'Too stiff?', 'a'), replace(base, lines, 'luxuriously', 'sparsely')];
  assert.equal(wordsAt(mergeChecked(base, noted, agent)), 'polite to listen');
  assert.equal(wordsAt(mergeChecked(base, agent, noted)), 'polite to listen');
  const reworded = mergeChecked(noted, replace(noted, lines, 'luxuriously', 'sparsely'), replace(noted, lines, 'polite', 'proper'));
  assert.equal(wordsAt(reworded), 'proper to listen');
  const removed = mergeChecked(noted, noted, { ...noted, annotations: [] });
  assert.deepEqual([removed.annotations, removed.conflicts], [[], []]);
  const answered = { ...noted, texts: new Map(noted.texts).set(noted.annotations[0]!.body, 'Too stiff? No.') };
  assert.deepEqual(mergeChecked(noted, answered, { ...noted, annotations: [] }).conflicts, [{ kind: 'note', annotation: 'a' }]);
});

test('a note goes where the side that edited its words put it, unless the draft deleted them', () => {
  const noted = annotate(base, lines, 'polite', 'Too stiff?', 'a');
  const agent = replace(noted, lines, 'polite', 'proper');
  const from = agent.texts.get(lines)!.indexOf('proper');
  const reworded: Snapshot = { ...agent, annotations: [{ ...agent.annotations[0]!, range: { from, to: from + 6 }, resolved: true }] };
  const merged = mergeChecked(noted, replace(noted, lines, 'luxuriously', 'sparsely'), reworded);
  assert.equal(wordsAt(merged), 'proper');
  assert.equal(merged.annotations[0]!.resolved, true);
  for (const other of [replace(noted, lines, 'luxuriously', 'sparsely'), replace(noted, lines, 'polite', 'rude')]) {
    assert.equal(wordsAt(mergeChecked(noted, reworded, other)), 'proper');
  }
  const wide = annotate(base, lines, 'it polite', 'Too stiff?', 'a');
  const [mine, theirs] = ['proper', 'rude'].map((word): Snapshot => {
    const changed = replace(wide, lines, 'polite', word);
    const start = changed.texts.get(lines)!.indexOf(`it ${word}`);
    return { ...changed, annotations: [{ ...changed.annotations[0]!, range: { from: start, to: start + 3 + word.length } }] };
  }) as [Snapshot, Snapshot];
  assert.equal(wordsAt(mergeChecked(wide, mine, theirs)), 'it proper');
  // Deleting a word and then typing another leaves the new one outside the note, and it stays so.
  const [cut, typed] = [replace(wide, lines, 'polite', ''), replace(wide, lines, 'polite', 'proper')];
  assert.equal(wordsAt(mergeChecked(wide, { ...typed, annotations: cut.annotations }, wide)), 'it ');
  assert.equal(wordsAt(mergeChecked(wide, wide, { ...typed, annotations: cut.annotations })), 'it ');
  const retyped: Snapshot = { ...noted, annotations: [{ ...noted.annotations[0]!, range: null }] };
  assert.equal(wordsAt(mergeChecked(noted, retyped, replace(noted, lines, 'luxuriously', 'sparsely'))), null);
});

test('undoing an edit that took a note\'s words puts the note back', () => {
  const noted = annotate(base, lines, 'polite', 'Too stiff?', 'a');
  const landed = mergeChecked(noted, noted, replace(noted, lines, 'polite', 'proper'));
  assert.equal(wordsAt(landed), null);
  const undone = mergeChecked(landed, replace(landed, lines, 'luxuriously', 'sparsely'), noted);
  assert.equal(wordsAt(undone), 'polite');
});

test('a note stays on a word when the words on both sides of it change', () => {
  const noted = annotate(base, lines, 'think', 'Think?', 'a');
  const merged = mergeChecked(base, noted, replace(base, lines, 'didn’t think it polite', 'never think that polite'));
  assert.equal(wordsAt(merged), 'think');
});

test('a kept scene keeps its notes', () => {
  const noted = annotate(base, lines, 'polite', 'Too stiff?', 'a');
  const merged = mergeChecked(noted, replace(noted, lines, 'luxuriously', 'sparsely'), restructure(noted, { op: 'remove', node: scene.$id }));
  assert.equal(wordsAt(merged), 'polite');
});

test('a rewritten sentence is not mixed with an edit inside it', () => {
  const words = 'She set the letter on the table and walked slowly to the window.';
  const rewritten = 'Mara dropped the crumpled letter beside the lamp and crossed to the window.';
  const merged = mergeText(words, words.replace('table', 'desk'), rewritten);
  assert.equal(merged.text, words.replace('table', 'desk'));
  assert.equal(merged.conflicts.length, 1);
});

test('two sentences added at one place both stay, but two first drafts of a text conflict', () => {
  const both = mergeText('It rained.', 'It rained. A dog barked.', 'It rained. Lane sighed.');
  assert.deepEqual([both.text, both.conflicts], ['It rained. A dog barked. Lane sighed.', []]);
  // What both added is there once, whoever wrote more around it.
  for (const [draft, incoming] of [['It rained. A dog barked. Twice.', 'It rained. A dog barked.'], ['It rained. A dog barked.', 'It rained. A dog barked. Twice.']] as const) {
    const once = mergeText('It rained.', draft, incoming);
    assert.deepEqual([once.text, once.conflicts], ['It rained. A dog barked. Twice.', []]);
  }
  const alike = mergeText('It rained.', 'It rained. A dog barked twice.', 'It rained. A dog barked once.');
  assert.deepEqual([alike.text, alike.conflicts.length], ['It rained. A dog barked twice.', 1]);
  const first = mergeText('', 'A dog barked.', 'Lane sighed.');
  assert.deepEqual([first.text, first.conflicts.length], ['A dog barked.', 1]);
  assert.equal(mergeText('', 'A dog barked.', 'A dog barked.').text, 'A dog barked.');
});

test('an addition that the other side has too is used once, or reported if that may be a coincidence', () => {
  const base_ = 'Lane hums. He waits by the door.';
  const beside = mergeText(base_, 'A dog barks. Nobody. He waits by the door.', 'A dog barks. Lane hums. He waits by the door.');
  assert.deepEqual([beside.text, beside.conflicts], ['A dog barks. Nobody. He waits by the door.', []]);
  const short = mergeText('It rained.', 'It rained. A dog barked.', 'It rained. A dog.');
  assert.deepEqual([short.text, short.conflicts.length], ['It rained. A dog barked.', 1]);
});

test('two additions do not run together when the words between them are deleted', () => {
  const merged = mergeText('She sat down ; then she rose, and left .', 'She sat down .', 'She sat down there; then she rose, and left for good.');
  assert.deepEqual([merged.text, merged.conflicts], ['She sat down there for good.', []]);
});

test('a note stays on a word that only looks new because it moved up', () => {
  const noted = annotate(replace(base, lines, 'polite to listen, sir', 'old gray '), lines, 'gray', 'Gray?', 'a');
  const plain = { ...noted, annotations: [] };
  assert.equal(wordsAt(mergeChecked(plain, noted, replace(plain, lines, 'old gray ', 'gray letter'))), 'gray');
});

test('a field that both added keeps the draft\'s, and reports the other', () => {
  const add = (text: string): Snapshot => ({
    ...base, tree: { ...base.tree, treatment: { $text: text } }, texts: new Map(base.texts).set(text, `The ${text} treatment`),
  });
  const merged = mergeChecked(base, add('first'), add('second'));
  assert.deepEqual(merged.tree.treatment, { $text: 'first' });
  assert.deepEqual(merged.conflicts, [{ kind: 'field', node: (base.tree as unknown as Node).$id, field: 'treatment' }]);
});

test('one removes a field whose text the other edited', () => {
  const lane = script(base).characters.find((node: Json) => node.$slug === 'lane');
  const removed: Snapshot = structuredClone(base);
  delete script(removed).characters.find((node: Json) => node.$slug === 'lane').description;
  const edited = replace(base, lane.description.$text, base.texts.get(lane.description.$text)!, 'A discreet manservant.');
  const conflict = [{ kind: 'field', node: lane.$id, field: 'description' }];
  const description = (snapshot: Snapshot) => script(snapshot).characters.find((node: Json) => node.$slug === 'lane').description;
  const [kept, gone] = [mergeChecked(base, edited, removed), mergeChecked(base, removed, edited)];
  assert.deepEqual([description(kept), kept.conflicts], [lane.description, conflict]);
  assert.deepEqual([description(gone), gone.conflicts], [undefined, conflict]);
  assert.equal(description(mergeChecked(base, base, removed)), undefined);
});

test('a scene that both put back with different words keeps the draft\'s', () => {
  const without = restructure(base, { op: 'remove', node: scene.$id });
  const full = { ...base, texts: new Map(base.texts).set(lines, `${base.texts.get(lines)}\n`) };
  const merged = mergeChecked(without, replace(full, lines, 'luxuriously', 'sparsely'), full);
  assert.equal(merged.texts.get(lines), full.texts.get(lines)!.replace('luxuriously', 'sparsely'));
  assert.deepEqual(kinds(merged), ['text']);
});

test('a text that both created keeps only the draft\'s words, even if it ends in a line break', () => {
  const without = restructure(base, { op: 'remove', node: scene.$id });
  const [draft, incoming] = ['A dog barks.\n', 'Lane sighs.'].map((words): Snapshot => ({ ...base, texts: new Map(base.texts).set(lines, words) })) as [Snapshot, Snapshot];
  const merged = mergeChecked(without, draft, incoming);
  assert.equal(merged.texts.get(lines), 'A dog barks.\n');
  assert.deepEqual(kinds(merged), ['text']);
});

test('a scene that both added, in different places, stays where the draft has it', () => {
  const move = (act_: number) => restructure(base, { op: 'move', node: scene.$id, to: { parent: act(act_).$id, field: 'scenes', after: null } });
  const without = restructure(base, { op: 'remove', node: scene.$id });
  const merged = mergeChecked(without, move(1), move(2));
  assert.equal(order(merged, 1)[0], scene.$id);
  assert.deepEqual(merged.conflicts, [{ kind: 'moved', node: scene.$id }]);
  assert.deepEqual(kinds(mergeChecked(without, move(1), move(1))), []);
});

test('two moves that would put nodes inside each other', () => {
  const node = ($id: string, ...parts: unknown[]) => ({ $id, parts });
  const snapshot = (...parts: unknown[]): Snapshot => ({ tree: node('root', ...parts), texts: new Map(), annotations: [] });
  const merged = merge(snapshot(node('a'), node('b')), snapshot(node('b', node('a'))), snapshot(node('a', node('b'))));
  assert.deepEqual(merged.tree, node('root', node('b', node('a'))));
  assert.deepEqual(merged.conflicts, [{ kind: 'moved', node: 'b' }]);
  // The draft put b in a. The incoming side put c in a new list in b, and a in c.
  const through = merge(snapshot(node('a'), node('b'), node('c')), snapshot(node('a', node('b')), node('c')),
    snapshot({ ...node('b'), more: [node('c', node('a'))] }));
  assert.deepEqual(through.tree, node('root', node('a', { ...node('b'), more: [node('c')] })));
  assert.deepEqual(through.conflicts, [{ kind: 'moved', node: 'a' }]);
});

/** A play with the given fields, where the ID of each text is also its words. */
const play = (fields: Record<string, unknown>, words: Record<string, string> = {}): Snapshot => {
  const tree = { $id: 'play', title: { $text: 'title' }, ...fields };
  return { tree, texts: new Map([...textsWithin(tree)].map((id) => [id, words[id] ?? id])), annotations: [] };
};
const beat = (name: string) => ({ $id: name, $slug: name, text: { $text: `${name} text` } });
const grouped = (...beats: unknown[]) => [{ $id: 'scene', $slug: 'scene', beats }];

test('a list that one side adds stays, with everything in it', () => {
  const [before, after] = [play({}), play({ beats: [beat('one')], priority: 1 })];
  for (const [draft, incoming] of [[before, after], [after, before]] as const) {
    const merged = merge(before, draft, incoming);
    same(merged, after);
    assert.deepEqual(merged.conflicts, []);
  }
  const both = merge(before, play({ beats: [beat('one')] }), play({ beats: [beat('two')] }));
  assert.deepEqual([ids(both.tree.beats as Node[]).sort(), both.conflicts], [['one', 'two'], []]);
});

test('an agent groups beats into scenes while an author edits one and adds another', () => {
  const from = play({ beats: [beat('one'), beat('two')] });
  const agent = play({ scenes: grouped(beat('one'), beat('two')) });
  const edited = merge(from, play({ beats: [beat('one'), beat('two')] }, { 'one text': 'It rains.' }), agent);
  same(edited, play({ scenes: grouped(beat('one'), beat('two')) }, { 'one text': 'It rains.' }));
  assert.deepEqual(edited.conflicts, []);
  // The old list stays only for the beat that the agent did not know about.
  const report = [{ kind: 'field', node: 'play', field: 'beats' }];
  const added = play({ beats: [beat('one'), beat('two'), beat('three')] });
  for (const [draft, incoming] of [[added, agent], [agent, added]] as const) {
    const merged = merge(from, draft, incoming);
    same(merged, play({ beats: [beat('three')], scenes: grouped(beat('one'), beat('two')) }));
    assert.deepEqual(merged.conflicts, report);
  }
});

test('a field that both use for different things keeps the draft\'s, and reports the other', () => {
  const uses = [
    { notes: { $text: 'notes' } }, { notes: 1 }, { notes: grouped(beat('one')) }, { notes: [] },
    { notes: { $id: 'a', text: { $text: 'a' } } }, { notes: { $id: 'b', text: { $text: 'b' } } },
  ].map((fields) => play(fields));
  for (const draft of uses) {
    for (const incoming of uses.filter((each) => each !== draft && !(Array.isArray(each.tree.notes) && Array.isArray(draft.tree.notes)))) {
      const merged = merge(play({}), draft, incoming);
      same(merged, draft);
      assert.deepEqual(merged.conflicts, [{ kind: 'field', node: 'play', field: 'notes' }]);
    }
  }
  // The same is true if the draft only removed it.
  for (const from of uses) {
    for (const incoming of uses.filter((each) => each !== from && !(Array.isArray(each.tree.notes) && Array.isArray(from.tree.notes)))) {
      const merged = merge(from, play({}), incoming);
      same(merged, play({}));
      assert.deepEqual(merged.conflicts, [{ kind: 'field', node: 'play', field: 'notes' }]);
    }
  }
  // A beat that was already in the play goes back to where the draft has it.
  const merged = merge(play({ beats: [beat('one')] }), play({ beats: [beat('one')], opening: 1 }), play({ beats: [], opening: beat('one') }));
  same(merged, play({ beats: [beat('one')], opening: 1 }));
  assert.deepEqual(kinds(merged).sort(), ['field', 'moved']);
});

test('a text keeps an edit when its field is renamed, but not when it is replaced', () => {
  const [from, edited] = [play({ notes: { $text: 'notes' } }), play({ notes: { $text: 'notes' } }, { notes: 'It rains.' })];
  const renamed = play({ ideas: { $text: 'notes' } });
  for (const [draft, incoming] of [[edited, renamed], [renamed, edited]] as const) {
    const merged = merge(from, draft, incoming);
    same(merged, play({ ideas: { $text: 'notes' } }, { notes: 'It rains.' }));
    assert.deepEqual(merged.conflicts, []);
  }
  const twice = merge(from, renamed, play({ remarks: { $text: 'notes' } }));
  same(twice, renamed);
  assert.deepEqual(kinds(twice), ['field']);
  // The new name is taken, so the text stays under its old one.
  const taken = play({ notes: { $text: 'notes' }, ideas: 1 });
  same(merge(from, taken, renamed), taken);
  for (const other of [play({ notes: 1 }), play({ notes: { $text: 'new' } })]) {
    for (const [draft, incoming] of [[edited, other], [other, edited]] as const) {
      const merged = merge(from, draft, incoming);
      same(merged, draft);
      assert.deepEqual(merged.conflicts, [{ kind: 'field', node: 'play', field: 'notes' }]);
    }
  }
});

test('deleting a node that gained an empty list is reported', () => {
  const act_ = (fields: object) => play({ acts: [{ $id: 'act', $slug: 'act', ...fields }] });
  assert.deepEqual(merge(act_({}), play({ acts: [] }), act_({ scenes: [] })).conflicts, [{ kind: 'deleted', node: 'act' }]);
  assert.deepEqual(merge(act_({}), act_({ scenes: [] }), play({ acts: [] })).conflicts, [{ kind: 'kept', node: 'act' }]);
  assert.deepEqual(treeChanges(act_({}).tree, act_({ scenes: [] }).tree), [{ op: 'edit', node: 'act' }]);
  // A node that held one node, which was moved out first, is shown without that field.
  const [removed] = treeChanges(act_({ opening: beat('one') }).tree, play({ acts: [], beats: [beat('one')] }).tree).filter(({ op }) => op === 'remove');
  assert.deepEqual(removed, { op: 'remove', node: 'act', place: { parent: 'play', field: 'acts', after: null }, subtree: { $id: 'act', $slug: 'act' } });
});

test('tree changes name each node that was added, moved, renamed, or edited', () => {
  const to = { parent: act(0).$id, field: 'scenes', after: null };
  const changes = (after: Snapshot) => treeChanges(base.tree, after.tree);
  assert.deepEqual(changes(base), []);
  assert.deepEqual(changes(replace(base, lines, 'luxuriously', 'sparsely')), [], 'the tree holds no text');
  const inserted = restructure(base, { op: 'insert', to, texts: { title: 'Tea' } });
  assert.deepEqual(changes(inserted), [{ op: 'insert', node: order(inserted, 0)[0] }]);
  // Moving the first scene to the end moves one scene, not all of the others.
  const last = restructure(base, { op: 'move', node: scene.$id, to: { ...to, after: order(base, 0).at(-1)! } });
  assert.deepEqual(changes(last), [{ op: 'move', node: scene.$id }]);

  const changed = structuredClone(restructure(base, { op: 'move', node: scene.$id, to: { ...to, parent: act(1).$id } }));
  Object.assign(act(1, changed).scenes[0], { $slug: 'tea' });
  const lane = script(changed).characters.find((node: Json) => node.$slug === 'lane');
  delete lane.description;
  const found = changes(changed);
  assert.deepEqual(found.filter(({ node }) => node === scene.$id).map(({ op }) => op), ['move', 'rename']);
  assert.deepEqual(found.filter(({ node }) => node !== scene.$id), [{ op: 'edit', node: lane.$id }]);
});

test('tree changes name only the outermost node that was added or removed', () => {
  const removed = restructure(base, { op: 'remove', node: next.$id });
  const place = { parent: act(0).$id, field: 'scenes', after: scene.$id };
  assert.deepEqual(treeChanges(base.tree, removed.tree), [{ op: 'remove', node: next.$id, place, subtree: next }]);
  assert(next.beats.length > 0);
  assert.deepEqual(treeChanges(removed.tree, base.tree), [{ op: 'insert', node: next.$id }]);
  // What was moved out first is not gone.
  const [beat, ...beats] = next.beats as Node[];
  const out = restructure(base, { op: 'move', node: beat!.$id, to: { parent: scene.$id, field: 'beats', after: null } });
  const changes = treeChanges(base.tree, restructure(out, { op: 'remove', node: next.$id }).tree);
  assert.deepEqual(changes, [{ op: 'move', node: beat!.$id }, { op: 'remove', node: next.$id, place, subtree: { ...next, beats } }]);
});

test('merging with no changes on one side gives the other side', () => {
  for (let seed = 1; seed <= 40; seed++) {
    const random = randomFrom(seed);
    const loose = seed > 20;
    let count = 0;
    const word = () => `x${count++}`;
    const edit = (snapshot: Snapshot, edits: number) => {
      for (let done = 0; done < edits; done++) snapshot = (loose ? looseEdit : randomEdit)(snapshot, random, 'x', word);
      return snapshot;
    };
    const from = edit(loose ? looseTree(word) : small, loose ? 10 : 40);
    const changed = edit(from, loose ? 10 : 40);
    for (const [draft, incoming] of [[changed, from], [from, changed], [changed, changed]] as const) {
      const merged = (loose ? merge : mergeChecked)(from, draft, incoming);
      same(merged, changed);
      assert.deepEqual(merged.conflicts, []);
    }
  }
});

for (const loose of [false, true]) test(`random edits${loose ? ' that follow no schema' : ''}: nothing is lost, and an undo removes only the incoming work`, (t) => {
  const start = withUniqueWords(base);
  const join = loose ? merge : mergeChecked;
  Object.assign(slips, { notes: 0, left: 0 });
  let [conflicts, undone, clean] = [0, 0, 0];
  for (let seed = 1; seed <= rounds; seed++) {
    const random = randomFrom(seed);
    let count = 0;
    const edit = (snapshot: Snapshot, name: string, edits: number) => {
      for (let done = 0; done < edits; done++) snapshot = (loose ? looseEdit : randomEdit)(snapshot, random, name, () => `${name}${count++}`);
      return snapshot;
    };
    try {
      const from = edit(loose ? looseTree(() => `first${count++}`) : seed % 4 ? withUniqueWords(small) : start, 'old', loose ? 3 : 10);
      const draft = edit(from, 'ana', 1 + random.below(loose ? 8 : 40));
      const agent = edit(from, 'agent', 1 + random.below(loose ? 12 : 80));
      const landed = join(from, draft, agent);
      check(from, draft, agent, landed);
      conflicts += landed.conflicts.length;
      if (!landed.conflicts.length) clean++;

      const back = join(landed, landed, draft);
      same(back, draft);
      assert.deepEqual(back.conflicts, []);
      const later = edit(landed, 'ben', random.below(loose ? 8 : 30));
      const undo = join(landed, later, draft);
      check(landed, later, draft, undo);
      undone += undo.conflicts.length;
    } catch (error) {
      throw new Error(`Seed ${seed}: ${(error as Error).message}`, { cause: error });
    }
  }
  assert(slips.notes + slips.left <= Math.ceil(rounds / 1000), JSON.stringify(slips));
  t.diagnostic(`${rounds} rounds: ${JSON.stringify(slips)}; ${conflicts} conflicts when landing (${clean} rounds had none), ${undone} when undoing`);
});
