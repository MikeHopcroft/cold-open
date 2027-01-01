import assert from 'node:assert/strict';
import * as fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { mapAnchor } from '../../core/annotations.ts';
import { applyBatch } from '../../core/edit.ts';
import { loadProject } from '../../core/files.ts';
import type { Merged, Node, PlacedAnnotation, Snapshot, Tree } from '../../core/merge.ts';
import { assertValidProject, defaultSchema, deriveSlug, freeSlug, textsWithin, typeFields } from '../../core/project.ts';
import type { ProjectModel } from '../../core/project.ts';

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
type Random = ReturnType<typeof randomFrom>;

const wordsOf = (text: string): string[] => text.match(/[\p{L}\p{N}]+/gu) ?? [];

/** Where a collection member is. */
export interface Position {
  readonly parent: string;
  readonly field: string;
  readonly index: number;
}

export interface Entry {
  readonly node: Node;
  /** Empty if the schema does not know this kind of node. */
  readonly type: string;
  readonly address: string;
  readonly parent?: string;
  /** Absent for nodes outside a collection, such as the script. */
  readonly position?: Position;
}

const isNode = (value: unknown): value is Node => value !== null && typeof value === 'object' && typeof (value as Node).$id === 'string';
const isList = (value: unknown): value is Node[] => Array.isArray(value) && value.every(isNode);

/** Every node in any tree by $id, parents before children. */
export function indexTree(tree: Tree): Map<string, Entry> {
  const entries = new Map<string, Entry>();
  const visit = (node: Node, type: string, address: string, parent?: string, position?: Position): void => {
    assert(!entries.has(node.$id), `${node.$id} is in the tree twice`);
    entries.set(node.$id, { node, type, address, ...(parent ? { parent } : {}), ...(position ? { position } : {}) });
    for (const [field, value] of Object.entries(node)) {
      const spec = type ? typeFields(defaultSchema, type)[field] : undefined;
      const inner = spec?.kind === 'node' || spec?.kind === 'collection' ? spec.type : '';
      const path = address ? `${address}/${field}` : field;
      if (isNode(value)) visit(value, inner, path, node.$id);
      if (isList(value)) value.forEach((member, index) => visit(member, inner, `${path}/${member.$slug}`, node.$id, { parent: node.$id, field, index }));
    }
  };
  visit(tree as Node, defaultSchema.root, '');
  return entries;
}

/** The $id of every node in a subtree, including its root. */
export function nodesWithin(node: unknown, found = new Set<string>()): Set<string> {
  if (node !== null && typeof node === 'object') {
    if (typeof (node as Node).$id === 'string') found.add((node as Node).$id);
    Object.values(node).forEach((value) => nodesWithin(value, found));
  }
  return found;
}

/** The core's model of a draft. Structural edits do not depend on the text, so they can leave it out. */
export function toModel(tree: Tree, read: (text: string) => string = () => ''): ProjectModel {
  return { document: tree, texts: new Map([...textsWithin(tree)].map((id) => [id, read(id)])) };
}

/** Throws unless the core accepts the draft. */
export function assertValidDraft(tree: Tree, read: (text: string) => string): void {
  assertValidProject(toModel(tree, read));
}

/** A structural edit, as an author would ask for it. A null `after` is the start of the list. */
export type Change =
  | { readonly op: 'insert'; readonly to: Place; readonly texts: Readonly<Record<string, string>> }
  | { readonly op: 'move'; readonly node: string; readonly to: Place }
  | { readonly op: 'remove'; readonly node: string };
export interface Place { readonly parent: string; readonly field: string; readonly after: string | null }

/** Makes a structural edit with the core's operations. Keeps the texts of what it removes. */
export function restructure(snapshot: Snapshot, change: Change): Snapshot {
  const entries = indexTree(snapshot.tree);
  const apply = (...operations: unknown[]): Tree => applyBatch(toModel(snapshot.tree), defaultSchema, operations).model.document;
  const finish = (tree: Tree, added: Iterable<[string, string]> = []): Snapshot => {
    const used = textsWithin(tree);
    return { tree, texts: new Map([...snapshot.texts, ...added]), annotations: snapshot.annotations.filter(({ text }) => used.has(text)) };
  };
  if (change.op === 'remove') return finish(apply({ op: 'remove', node: `#${change.node}` }));

  const { parent, field, after } = change.to;
  const owner = entries.get(parent)!;
  const place = after === null ? { atStart: true } : { after: `#${after}` };
  const slugs = (owner.node[field] as Node[]).filter(({ $id }) => change.op === 'insert' || $id !== change.node).map(({ $slug }) => $slug!);
  if (change.op === 'move') {
    const node = `#${change.node}`;
    const old = entries.get(change.node)!.node.$slug!;
    const slug = freeSlug(old, slugs);
    return finish(apply(
      { op: 'move', node, toCollection: `#${parent}/${field}`, ...place },
      ...(slug === old ? [] : [{ op: 'setSlug', node, slug }]),
    ));
  }

  const spec = typeFields(defaultSchema, owner.type)[field]!;
  if (spec.kind !== 'collection') throw new Error(`${field} is not a collection.`);
  const value: Record<string, unknown> = { $slug: freeSlug(deriveSlug(change.texts.title ?? `new-${spec.type}`), slugs) };
  for (const [name, part] of Object.entries(typeFields(defaultSchema, spec.type))) {
    if (part.kind === 'text' && (!part.optional || name in change.texts)) value[name] = '';
    if (part.kind === 'collection') value[name] = [];
  }
  const tree = apply({ op: 'insert', collection: `#${parent}/${field}`, value, ...place });
  const [, { node }] = [...indexTree(tree)].find(([id]) => !entries.has(id))!;
  const texts = new Map([...textsWithin(node)].map((id) => [id, '']));
  for (const [name, text] of Object.entries(change.texts)) texts.set((node[name] as { $text: string }).$text, text);
  return finish(tree, texts);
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
export function randomEdit(snapshot: Snapshot, random: Random, name: string, word: () => string, kind = random.below(20)): Snapshot {
  const entries = [...indexTree(snapshot.tree).values()];
  const members = entries.filter((entry) => entry.position);
  const collection = (type: string) => {
    if (!type) return undefined;
    const [parentType, field] = ({ scene: ['act', 'scenes'], beat: ['scene', 'beats'], act: ['script', 'acts'], character: ['script', 'characters'] } as const)[type as 'scene'];
    const parent = random.pick(entries.filter((entry) => entry.type === parentType));
    if (!parent) return undefined;
    const siblings = parent.node[field] as Node[];
    return { parent: parent.node.$id, field, siblings };
  };
  if (kind < 12) {
    const text = random.pick([...textsWithin(snapshot.tree), ...snapshot.annotations.map(({ body }) => body)]);
    if (!text) return snapshot;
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
    if (!text) return snapshot;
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

/** A small tree of no particular kind, for edits that follow no schema. */
export function looseTree(word: () => string): Snapshot {
  const texts = new Map<string, string>();
  const node = (fields: Record<string, unknown> = {}): Node => {
    const text = crypto.randomUUID();
    texts.set(text, `${word()} ${word()} ${word()}`);
    return { $id: crypto.randomUUID(), $slug: word(), a: { $text: text }, ...fields };
  };
  const list = (make: () => Node) => Array.from({ length: 3 }, make);
  const { $slug: _, ...tree } = node({ b: list(() => node({ b: list(node) })), c: node(), d: 1 });
  return { tree, texts, annotations: [] };
}

/** One random edit that can add, remove, rename, or change the form of any field. */
export function looseEdit(snapshot: Snapshot, random: Random, name: string, word: () => string): Snapshot {
  if (random.below(3) === 0) return randomEdit(snapshot, random, name, word, random.below(15)); // Only words and notes.
  const tree = structuredClone(snapshot.tree) as Node;
  const texts = new Map(snapshot.texts);
  const entries = [...indexTree(tree).values()];
  const { node } = random.pick(entries);
  const names = ['a', 'b', 'c', 'd', 'e'];
  const field = random.pick(names);
  const free = names.filter((each) => node[each] === undefined);
  const lists = names.filter((each) => isList(node[each]));
  const text = () => {
    const id = crypto.randomUUID();
    texts.set(id, `${word()} ${word()}`);
    return { $text: id };
  };
  const make = (slug: boolean): Node => ({ $id: crypto.randomUUID(), ...(slug ? { $slug: word() } : {}), ...(random.below(4) ? { a: text() } : {}) });
  const put = (list: Node[], ...nodes: Node[]) => list.splice(random.below(list.length + 1), 0, ...nodes);

  const kind = random.below(20);
  if (kind < 3) node[field] = text();
  else if (kind < 5) node[field] = random.below(5);
  else if (kind < 7) node[field] = Array.from({ length: random.below(3) }, () => make(true));
  else if (kind < 9) node[field] = make(false);
  else if (kind < 11) delete node[field];
  else if (kind < 12 && free.length && node[field] !== undefined) {
    node[random.pick(free)] = node[field];
    delete node[field];
  } else if (kind < 14 && lists.length) put(node[random.pick(lists)] as Node[], make(true));
  else if (kind < 16 && lists.length && free.length) {
    // Puts some of a list into new nodes in a new list, as when an agent groups beats into scenes.
    const from = random.pick(lists);
    const members = node[from] as Node[];
    const groups = Array.from({ length: 1 + random.below(2) }, () => ({ node: make(true), members: [] as Node[] }));
    const all = random.below(3) > 0;
    const grouped = members.filter(() => all || random.below(2));
    for (const member of grouped) random.pick(groups).members.push(member);
    node[random.pick(free)] = groups.map((group) => ({ ...group.node, [from]: group.members }));
    if (all && random.below(2)) delete node[from];
    else node[from] = members.filter((member) => !grouped.includes(member));
  } else if (kind < 17 && lists.length) {
    const list = node[random.pick(lists)] as Node[];
    list.splice(random.below(list.length), 1);
  } else {
    const moved = random.pick(entries.filter(({ position }) => position));
    const targets = moved && entries.filter((entry) => !nodesWithin(moved.node).has(entry.node.$id));
    const target = targets && random.pick(targets).node;
    const list = target && (isList(target[field]) ? target[field] : target[field] === undefined ? (target[field] = []) : undefined);
    if (moved && Array.isArray(list)) {
      const { parent, field: old } = moved.position!;
      const siblings = entries.find((entry) => entry.node.$id === parent)!.node[old] as Node[];
      siblings.splice(siblings.indexOf(moved.node), 1);
      put(list as Node[], moved.node);
    }
  }
  const used = textsWithin(tree);
  return { tree, texts, annotations: snapshot.annotations.filter((note) => used.has(note.text)) };
}

/** The same project with every word different, so that a test can follow each one. */
export function withUniqueWords(snapshot: Snapshot): Snapshot {
  let count = 0;
  return { ...snapshot, texts: new Map([...snapshot.texts].map(([id, text]) => [id, text.replace(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu, () => `w${count++}`)])) };
}

function allWords({ tree, texts, annotations }: Snapshot): Set<string> {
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
    if (conflict.kind === 'field') {
      textsWithin(old.get(conflict.node)?.node[conflict.field]).forEach((text) => all(text, from));
      textsWithin(now.get(conflict.node)?.node[conflict.field]).forEach((text) => all(text, incoming));
    }
    if (conflict.kind === 'moved' || conflict.kind === 'deleted' || conflict.kind === 'kept' || conflict.kind === 'field') {
      const places = [[old, from], [now, incoming], [indexTree(merged.tree), merged]] as const;
      // Something in it may hold other nodes in another version.
      const inside = new Set(conflict.kind === 'field' ? nodesWithin(now.get(conflict.node)?.node[conflict.field]) : [conflict.node]);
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
  for (const [id, { parent }] of wanted) {
    const at = found.get(id);
    if (!at) assert(nodes.has(id) || (before.has(id) && !kept.has(id)), `node ${id} was lost without a conflict`);
    else if (before.get(id)?.parent !== parent) {
      assert(at.parent === parent || nodes.has(id), `the move of ${id} was lost without a conflict`);
    }
  }
  const places = JSON.stringify(merged.tree).match(/"\$text":"[^"]*"/g) ?? [];
  assert.equal(new Set(places).size, places.length, 'a text is in two fields');
  // Every change to which fields a node has, and to what is in them, is made or reported.
  const form = (node: Node | undefined, field: string): string | undefined => {
    const value = node?.[field];
    return isList(value) ? 'list' : isNode(value) ? 'node' : JSON.stringify(value);
  };
  for (const [id, { node }] of found) {
    const sides = [before, kept, wanted].map((side) => side.get(id)?.node);
    const [first] = sides;
    for (const field of new Set([node, ...sides].flatMap((each) => Object.keys(each ?? {})))) {
      if (field === '$slug') continue;
      const [was, is, next] = sides.map((side) => form(side ?? first, field));
      const end = form(node, field);
      const clash = merged.conflicts.some((conflict) => conflict.kind === 'field' && conflict.node === id && conflict.field === field);
      // A field for one node goes when that node does, which is reported by itself.
      const gone = end === undefined && [...nodesWithin(wanted.get(id)?.node[field])].some((each) => nodes.has(each));
      assert(clash || gone || end === (is === was ? next : is), `${field} of ${id} was ${was}, became ${is} and ${next}, and ended as ${end}`);
      // The draft's wins, except that a list it removed comes back for what was added to it.
      if (clash && is !== was && !(is === undefined && was === 'list' && end === 'list')) assert.equal(end, is, `the draft's ${field} of ${id} was lost`);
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
