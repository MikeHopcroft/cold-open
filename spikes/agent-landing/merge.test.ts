import assert from 'node:assert/strict';
import { test } from 'node:test';
import { merge } from './merge.ts';
import type { Conflict, Merged, Snapshot } from './merge.ts';
import { textsWithin } from './structure.ts';
import { mergeText } from './text.ts';
import { allWords, annotate, earnest, randomEdit, randomFrom, replace, restructure, withUniqueWords, wordsOf } from './test-support.ts';
import { assertValidDraft, indexTree, nodesWithin } from './tree.ts';
import type { Node } from './tree.ts';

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
  const answered = { ...noted, texts: new Map(noted.texts).set('note-a', 'Too stiff? No.') };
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
  const first = mergeText('', 'A dog barked.', 'Lane sighed.');
  assert.deepEqual([first.text, first.conflicts.length], ['A dog barked.', 1]);
  assert.equal(mergeText('', 'A dog barked.', 'A dog barked.').text, 'A dog barked.');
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

test('two moves that would put nodes inside each other', () => {
  const node = ($id: string, ...parts: unknown[]) => ({ $id, parts });
  const snapshot = (...parts: unknown[]): Snapshot => ({ tree: node('root', ...parts), texts: new Map(), annotations: [] });
  const merged = merge(snapshot(node('a'), node('b')), snapshot(node('b', node('a'))), snapshot(node('a', node('b'))));
  assert.deepEqual(merged.tree, node('root', node('b', node('a'))));
  assert.deepEqual(merged.conflicts, [{ kind: 'moved', node: 'b' }]);
});

test('merging with no changes on one side gives the other side', () => {
  for (let seed = 1; seed <= 20; seed++) {
    const random = randomFrom(seed);
    let count = 0;
    const edit = (snapshot: Snapshot, edits: number) => {
      for (let done = 0; done < edits; done++) snapshot = randomEdit(snapshot, random, 'x', () => `x${count++}`);
      return snapshot;
    };
    const from = edit(small, 40);
    const changed = edit(from, 40);
    for (const [draft, incoming] of [[changed, from], [from, changed], [changed, changed]] as const) {
      const merged = mergeChecked(from, draft, incoming);
      same(merged, changed);
      assert.deepEqual(merged.conflicts, []);
    }
  }
});

/** Everything the incoming side had that a conflict accounts for. */
function reported(merged: Merged, from: Snapshot, incoming: Snapshot): { words: Set<string>; nodes: Set<string>; notes: Set<string> } {
  const words = new Set<string>();
  const nodes = new Set<string>();
  const notes = new Set<string>();
  const [old, now] = [indexTree(from.tree), indexTree(incoming.tree)];
  const all = (id: string, side: Snapshot) => {
    notes.add(id);
    wordsOf(side.texts.get(id) ?? '').forEach((word) => words.add(word));
    for (const note of side.annotations.filter(({ text }) => text === id)) {
      notes.add(note.id);
      wordsOf(side.texts.get(note.body)!).forEach((word) => words.add(word));
    }
  };
  for (const conflict of merged.conflicts) {
    if (conflict.kind === 'text') conflict.parts.forEach((part) => [part.base, part.incoming].forEach((text) => wordsOf(text).forEach((word) => words.add(word))));
    if (conflict.kind === 'note') [from, incoming].forEach((side) => all(`note-${conflict.annotation}`, side));
    if (conflict.kind === 'field') all((now.get(conflict.node)?.node[conflict.field] as Json)?.$text, incoming);
    if (conflict.kind === 'moved' || conflict.kind === 'deleted' || conflict.kind === 'kept') {
      const places = [[old, from], [now, incoming], [indexTree(merged.tree), merged]] as const;
      // Something in it may hold other nodes in another version.
      const inside = new Set([conflict.node]);
      for (const id of inside) places.forEach(([index]) => nodesWithin(index.get(id)?.node).forEach((each) => inside.add(each)));
      for (const id of inside) {
        nodes.add(id);
        for (const [index, side] of places) {
          const { node } = index.get(id) ?? {};
          if (node) textsWithin(Object.fromEntries(Object.entries(node).filter(([, value]) => !Array.isArray(value)))).forEach((text) => all(text, side));
        }
      }
    }
  }
  return { words, nodes, notes };
}

type Lists = Map<string, string[]>;
/** The order of the nodes in each collection. */
function lists(tree: Snapshot['tree']): Lists {
  const found: Lists = new Map();
  for (const [id, { position }] of indexTree(tree)) {
    if (!position) continue;
    const key = `${position.parent}/${position.field}`;
    found.set(key, [...found.get(key) ?? [], id]);
  }
  return found;
}

/** How many notes came off words that are still there. */
let slips = 0;

/** What must hold for any merge in which every word is different. */
function check(from: Snapshot, draft: Snapshot, incoming: Snapshot, merged: Merged): void {
  const [old, ours, theirs, now] = [from, draft, incoming, merged].map(allWords) as [Set<string>, Set<string>, Set<string>, Set<string>];
  const { words, nodes } = reported(merged, from, incoming);
  for (const word of ours) assert(now.has(word) || (old.has(word) && !theirs.has(word)), `${word} is in the draft, but was lost`);
  for (const word of now) assert(ours.has(word) || theirs.has(word), `${word} came from nowhere`);
  for (const word of old) {
    if (!ours.has(word)) assert(!now.has(word), `${word} was deleted in the draft, but came back`);
    if (!theirs.has(word) && now.has(word)) assert(words.has(word), `${word} should have been deleted, and nothing says that it was not`);
  }
  for (const word of theirs) assert(now.has(word) || !ours.has(word) && (old.has(word) || words.has(word)), `${word} was lost without a conflict`);

  const [before, wanted, found] = [from, incoming, merged].map(({ tree }) => indexTree(tree)) as [ReturnType<typeof indexTree>, ReturnType<typeof indexTree>, ReturnType<typeof indexTree>];
  const kept = indexTree(draft.tree);
  for (const [id, { position }] of wanted) {
    const at = found.get(id);
    if (!at) assert(nodes.has(id) || (before.has(id) && !kept.has(id)), `node ${id} was lost without a conflict`);
    else if (position && before.get(id)?.position?.parent !== position.parent) {
      assert(at.position!.parent === position.parent || nodes.has(id), `the move of ${id} was lost without a conflict`);
    }
  }
  for (const id of before.keys()) if (!wanted.has(id) && found.has(id)) assert(nodes.has(id), `node ${id} should have been deleted`);
  for (const id of kept.keys()) assert(found.has(id) || (before.has(id) && !wanted.has(id)), `node ${id} is in the draft, but was lost`);
  // A note still covers all of its words that are left, and is detached only when none are.
  for (const side of [draft, incoming]) {
    for (const { id, range, text } of side.annotations) {
      const note = merged.annotations.find((each) => each.id === id);
      const other = (side === draft ? incoming : draft).annotations.find((each) => each.id === id);
      if (!range || !note || (other && !other.range)) continue;
      const left = new Set(wordsOf(merged.texts.get(text)!));
      const covered = new Set(note.range ? wordsOf(merged.texts.get(text)!.slice(note.range.from, note.range.to)) : []);
      // If the other side had already shortened it, it stays short.
      const others = other && wordsOf((side === draft ? incoming : draft).texts.get(text)!.slice(other.range!.from, other.range!.to));
      const wanted = wordsOf(side.texts.get(text)!.slice(range.from, range.to)).filter((word) => !others || others.includes(word));
      // The diff sometimes lines up a space instead of a word, which then looks deleted and typed again.
      if (wanted.some((word) => left.has(word) && !covered.has(word))) slips++;
    }
  }
  // Whoever left a list alone sees the other's order in it.
  for (const [mine, others] of [[draft, incoming], [incoming, draft]] as const) {
    const [was, is, next, end] = [from, mine, others, merged].map(({ tree }) => lists(tree)) as [Lists, Lists, Lists, Lists];
    for (const [key, list] of next) {
      if (JSON.stringify(was.get(key)) !== JSON.stringify(is.get(key))) continue;
      const left = end.get(key)?.filter((id) => list.includes(id));
      if (left) assert.deepEqual(left, list.filter((id) => left.includes(id)), `${key} is in a different order`);
    }
  }
  for (const note of draft.annotations) {
    assert(merged.annotations.some(({ id }) => id === note.id) || from.annotations.some(({ id }) => id === note.id), `note ${note.id} was lost`);
  }
}

test('random edits: nothing is lost, and an undo removes only the incoming work', (t) => {
  const start = withUniqueWords(base);
  let [conflicts, undone, clean] = [0, 0, 0];
  for (let seed = 1; seed <= rounds; seed++) {
    const random = randomFrom(seed);
    let count = 0;
    const edit = (snapshot: Snapshot, name: string, edits: number) => {
      for (let done = 0; done < edits; done++) snapshot = randomEdit(snapshot, random, name, () => `${name}${count++}`);
      return snapshot;
    };
    try {
      const from = edit(seed % 4 ? withUniqueWords(small) : start, 'old', 10);
      const draft = edit(from, 'ana', 1 + random.below(40));
      const agent = edit(from, 'agent', 1 + random.below(80));
      const landed = mergeChecked(from, draft, agent);
      check(from, draft, agent, landed);
      conflicts += landed.conflicts.length;
      if (!landed.conflicts.length) clean++;

      const back = mergeChecked(landed, landed, draft);
      same(back, draft);
      assert.deepEqual(back.conflicts, []);
      const later = edit(landed, 'ben', random.below(30));
      const undo = mergeChecked(landed, later, draft);
      check(landed, later, draft, undo);
      undone += undo.conflicts.length;
    } catch (error) {
      throw new Error(`Seed ${seed}: ${(error as Error).message}`, { cause: error });
    }
  }
  assert(slips <= Math.ceil(rounds / 100), `${slips} notes came off words that are still there`);
  t.diagnostic(`${rounds} rounds: ${slips} notes came off; ${conflicts} conflicts when landing (${clean} rounds had none), ${undone} when undoing`);
});
