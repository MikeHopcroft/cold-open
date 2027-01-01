import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { mapAnchor } from '../../core/annotations.ts';
import { loadProject } from '../../core/files.ts';
import type { Merged, PlacedAnnotation, Snapshot } from '../../core/merge.ts';
import { textsWithin } from '../../core/project.ts';
import type { DraftStore } from './store.ts';
import { decide } from './structure.ts';
import type { Change } from './structure.ts';
import { indexTree, nodesWithin } from './tree.ts';
import type { Node } from './tree.ts';

// Unlike the one in Node, this can drop a connection without a goodbye.
globalThis.WebSocket = WebSocket as unknown as typeof globalThis.WebSocket;

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function until(condition: () => boolean | Promise<boolean>, what: string, timeout = 15_000): Promise<void> {
  const deadline = Date.now() + timeout;
  while (!(await condition())) {
    if (Date.now() > deadline) assert.fail(`Timed out waiting until ${what}.`);
    await pause(10);
  }
}

/** A place in a text that stays after the same character, wherever others type. */
export function placeAt(text: Y.Text, index: number): () => number {
  const position = Y.createRelativePositionFromTypeIndex(text, index, -1);
  return () => Y.createAbsolutePositionFromRelativePosition(position, text.doc!)!.index;
}

/** The text that a server would load after a restart. */
export async function storedDocument(store: DraftStore, draft: string): Promise<Y.Doc> {
  const document = new Y.Doc();
  for (const update of (await store.load(draft)).updates) Y.applyUpdate(document, update);
  return document;
}

/** An agent's finished work, which starts from the draft as it is now. */
export async function work(store: DraftStore, draft: string, change: (snapshot: Snapshot) => Snapshot): Promise<string> {
  const base = await store.createVersion(draft, 'service');
  return store.saveWork(draft, base, 'Agent', change(await store.loadVersion(base)));
}

/** The Earnest fixture as a new draft. */
export async function earnest(): Promise<Snapshot> {
  const { document, texts } = await loadProject(fs, fileURLToPath(new URL('../../fixtures/earnest', import.meta.url)));
  return { tree: document, texts, annotations: [] };
}

/** A small generator whose results can be repeated. */
export function randomFrom(seed: number) {
  const next = () => {
    seed = (seed + 0x6D2B79F5) | 0;
    let value = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
  const below = (limit: number) => Math.floor(next() * limit);
  return { below, /** Undefined if there are no items. */
    pick: <T>(items: readonly T[]): T => items[below(items.length)]! };
}
export type Random = ReturnType<typeof randomFrom>;

export const wordsOf = (text: string): string[] => text.match(/[\p{L}\p{N}]+/gu) ?? [];

/** Makes a structural edit as an author would, and fails if it is refused. */
export function restructure(snapshot: Snapshot, change: Change): Snapshot {
  const decision = decide(change, { tree: snapshot.tree, since: [], deleted: [], typing: () => undefined });
  if ('refusal' in decision) throw new Error(decision.refusal.message);
  const tree = decision.tree ?? snapshot.tree;
  const used = textsWithin(tree);
  return {
    tree, texts: new Map([...snapshot.texts, ...decision.texts ?? []]),
    annotations: snapshot.annotations.filter(({ text }) => used.has(text)),
  };
}

export function rewrite(snapshot: Snapshot, text: string, from: number, to: number, insert: string): Snapshot {
  const old = snapshot.texts.get(text)!;
  return {
    ...snapshot, texts: new Map(snapshot.texts).set(text, old.slice(0, from) + insert + old.slice(to)),
    annotations: snapshot.annotations.map((note) => (note.text !== text ? note
      : { ...note, range: mapAnchor({ range: note.range, touched: false }, [{ from, to, insert }], old.length).range })),
  };
}

/** Replaces words, which must appear exactly once in the text. */
export function replace(snapshot: Snapshot, text: string, find: string, insert: string): Snapshot {
  const old = snapshot.texts.get(text)!;
  const from = old.indexOf(find);
  if (from < 0 || old.includes(find, from + 1)) throw new Error(`Expected "${find}" once.`);
  return rewrite(snapshot, text, from, from + find.length, insert);
}

export function annotate(snapshot: Snapshot, text: string, find: string, note: string, id: string = crypto.randomUUID()): Snapshot {
  const from = snapshot.texts.get(text)!.indexOf(find);
  const annotation: PlacedAnnotation = {
    id, author: 'Ana', text, range: { from, to: from + find.length }, quote: find, body: crypto.randomUUID(), resolved: false,
  };
  return { ...snapshot, texts: new Map(snapshot.texts).set(annotation.body, note), annotations: [...snapshot.annotations, annotation] };
}

/** One random edit by someone whose new words all start with `name`. */
export function randomEdit(snapshot: Snapshot, random: Random, name: string, word: () => string): Snapshot {
  const entries = [...indexTree(snapshot.tree).values()];
  const members = entries.filter((entry) => entry.position);
  const collection = (type: string) => {
    const [parentType, field] = ({ scene: ['act', 'scenes'], beat: ['scene', 'beats'], act: ['script', 'acts'], character: ['script', 'characters'] } as const)[type as 'scene'];
    const parent = random.pick(entries.filter((entry) => entry.type === parentType));
    if (!parent) return undefined;
    const siblings = parent.node[field] as Node[];
    return { parent: parent.node.$id, field, siblings };
  };
  const kind = random.below(20);
  if (kind < 12) {
    const text = random.pick([...textsWithin(snapshot.tree), ...snapshot.annotations.map(({ body }) => body)]);
    const old = snapshot.texts.get(text)!;
    const words = [...old.matchAll(/[\p{L}\p{N}]+/gu)];
    if (!words.length) return rewrite(snapshot, text, 0, old.length, word());
    const first = random.below(words.length);
    const start = words[first]!.index;
    if (kind < 7) return rewrite(snapshot, text, start, start, `${word()} `);
    const last = words[Math.min(words.length - 1, first + random.below(kind < 11 ? 4 : 40))]!;
    return rewrite(snapshot, text, start, last.index + last[0].length, kind < 9 ? word() : '');
  }
  if (kind < 14) {
    const text = random.pick([...textsWithin(snapshot.tree)]);
    const words = [...snapshot.texts.get(text)!.matchAll(/[\p{L}\p{N}]+/gu)];
    const id = `${name}-${word()}`;
    if (words.length) return annotate(snapshot, text, random.pick(words)[0], word(), id);
    return snapshot;
  }
  if (kind < 15 && snapshot.annotations.length) {
    const { id } = random.pick(snapshot.annotations);
    return random.below(2) ? { ...snapshot, annotations: snapshot.annotations.filter((note) => note.id !== id) }
      : { ...snapshot, annotations: snapshot.annotations.map((note) => (note.id === id ? { ...note, resolved: !note.resolved } : note)) };
  }
  if (kind < 17) {
    const chosen = random.pick(members);
    const place = chosen && collection(chosen.type);
    if (!place) return snapshot;
    const { node } = chosen;
    const others = place.siblings.filter((sibling) => sibling.$id !== node.$id);
    return restructure(snapshot, { op: 'move', node: node.$id, to: { parent: place.parent, field: place.field, after: random.pick([null, ...others.map((other) => other.$id)]) } });
  }
  if (kind < 19) {
    const type = random.pick(['scene', 'beat', 'act', 'beat', 'scene']);
    const place = collection(type);
    if (!place) return snapshot;
    const titled: Record<string, string> = type === 'beat' ? { text: word() } : { title: word() };
    return restructure(snapshot, { op: 'insert', to: { parent: place.parent, field: place.field, after: random.pick([null, ...place.siblings.map((sibling) => sibling.$id)]) }, texts: titled });
  }
  const doomed = random.pick(members);
  return !doomed || (doomed.type === 'act' && random.below(4)) ? snapshot : restructure(snapshot, { op: 'remove', node: doomed.node.$id });
}

/** The same project with every word different, so that a test can follow each one. */
export function withUniqueWords(snapshot: Snapshot): Snapshot {
  let count = 0;
  return { ...snapshot, texts: new Map([...snapshot.texts].map(([id, text]) => [id, text.replace(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu, () => `w${count++}`)])) };
}

export function allWords({ tree, texts, annotations }: Snapshot): Set<string> {
  return new Set([...textsWithin(tree), ...annotations.map(({ body }) => body)].flatMap((id) => wordsOf(texts.get(id)!)));
}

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
    if (conflict.kind === 'note') {
      const { body } = [...from.annotations, ...incoming.annotations].find(({ id }) => id === conflict.annotation)!;
      [from, incoming].forEach((side) => all(body, side));
    }
    if (conflict.kind === 'field') textsWithin(now.get(conflict.node)?.node[conflict.field]).forEach((text) => all(text, incoming));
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

/** Rare flaws that we accept: notes that came off words that are still there, and words that should have been deleted. */
export const slips = { notes: 0, left: 0 };

/** What must hold for any merge in which every word is different. */
export function check(from: Snapshot, draft: Snapshot, incoming: Snapshot, merged: Merged): void {
  const [old, ours, theirs, now] = [from, draft, incoming, merged].map(allWords) as [Set<string>, Set<string>, Set<string>, Set<string>];
  const { words, nodes } = reported(merged, from, incoming);
  for (const word of ours) assert(now.has(word) || (old.has(word) && !theirs.has(word)), `${word} is in the draft, but was lost`);
  for (const word of now) assert(ours.has(word) || theirs.has(word), `${word} came from nowhere`);
  for (const word of old) {
    if (!ours.has(word)) assert(!now.has(word), `${word} was deleted in the draft, but came back`);
    // It should have been deleted, and nothing says that it was not.
    if (!theirs.has(word) && now.has(word) && !words.has(word)) slips.left++;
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
      if (wanted.some((word) => left.has(word) && !covered.has(word))) slips.notes++;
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
