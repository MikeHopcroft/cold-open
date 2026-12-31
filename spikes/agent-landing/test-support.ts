import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { mapAnchor } from '../../core/annotations.ts';
import { loadProject } from '../../core/project.ts';
import type { PlacedAnnotation, Snapshot } from './merge.ts';
import type { DraftStore } from './store.ts';
import { decide, textsWithin } from './structure.ts';
import type { Change } from './structure.ts';
import { indexTree, toTree } from './tree.ts';
import type { Node, Tree } from './tree.ts';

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
  return { ...toTree(await loadProject(fs, fileURLToPath(new URL('../../fixtures/earnest', import.meta.url)))), annotations: [] };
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
    id, author: 'Ana', text, range: { from, to: from + find.length }, quote: find, body: `note-${id}`, resolved: false,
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

export type { Tree };
