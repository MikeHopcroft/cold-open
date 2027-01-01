import { mapAnchor } from './annotations.ts';
import type { TextChange, TextRange } from './annotations.ts';
import { freeSlug, textsWithin } from './project.ts';
import { mergeText } from './textmerge.ts';
import type { MergedText, TextConflict } from './textmerge.ts';

/**
 * Merges two sets of changes to a project: those already in the draft, and those
 * coming in. Landing an agent's work, undoing it, and merging two drafts all use
 * this, with different versions as the base.
 *
 * Where both sides changed the same thing, the draft's is kept. Every incoming
 * change is either in the result or in a conflict, except for slugs, which authors
 * never see. It works on any tree of nodes, whatever their types.
 */

/** The root node, with every other node inside it. Notes are kept beside it, not in it. */
export type Tree = Readonly<Record<string, unknown>>;

export type Node = Record<string, unknown> & { readonly $id: string; $slug?: string };

/** A note, in a version, where offsets are exact because the text never changes. */
export interface PlacedAnnotation {
  readonly id: string;
  readonly author: string;
  /** The ID of the text it is on. */
  readonly text: string;
  /** Null if the words it was on are gone. */
  readonly range: TextRange | null;
  /** The words it was attached to. */
  readonly quote: string;
  /** The ID of the text that holds the note itself. */
  readonly body: string;
  readonly resolved: boolean;
}

export interface Snapshot {
  readonly tree: Tree;
  readonly texts: ReadonlyMap<string, string>;
  readonly annotations: readonly PlacedAnnotation[];
}

export type Conflict =
  /** Both changed the same words, or created the same text. */
  | { readonly kind: 'text'; readonly text: string; readonly parts: readonly TextConflict[] }
  /** The draft deleted this node, and the incoming side had changed it or something in it. It stays deleted. */
  | { readonly kind: 'deleted'; readonly node: string }
  /** The incoming side deleted this node, and the draft had changed it or something in it. It stays. */
  | { readonly kind: 'kept'; readonly node: string }
  /** The draft moved this node elsewhere, or the place it was going to is gone. */
  | { readonly kind: 'moved'; readonly node: string }
  /** Both changed this field, or one removed it and the other changed something in it. */
  | { readonly kind: 'field'; readonly node: string; readonly field: string }
  /** One removed this note, and the other edited it. */
  | { readonly kind: 'note'; readonly annotation: string };

export interface Merged extends Snapshot {
  readonly conflicts: readonly Conflict[];
  /** Texts that both sides changed. The words are combined, but someone should check that they still make sense. */
  readonly combined: readonly string[];
  /** What to change in each of the draft's texts to get the merged one. */
  readonly changes: ReadonlyMap<string, readonly TextChange[]>;
}

/** Whether a field holds one node, or a list of them. */
type Form = 'one' | 'many';

/** A tree taken apart, so that its nodes can be moved about. */
interface Item {
  readonly parent: string | null;
  readonly field: string;
  /** Everything but child nodes. */
  readonly values: Record<string, unknown>;
  /** The fields that hold child nodes, in the order that they were written. */
  readonly fields: Map<string, Form>;
  readonly order: readonly string[];
}

class Parts {
  readonly items = new Map<string, Item>();
  readonly lists = new Map<string, string[]>();
  root = '';

  constructor(tree?: Tree) {
    if (tree) this.root = this.#add(tree as Node, null, '');
  }

  #add(node: Node, parent: string | null, field: string): string {
    const values: Record<string, unknown> = {};
    const fields = new Map<string, Form>();
    this.items.set(node.$id, { parent, field, values, fields, order: Object.keys(node) });
    for (const [key, value] of Object.entries(node)) {
      const children = Array.isArray(value) && value.every(isNode) ? value : isNode(value) ? [value] : undefined;
      if (!children) values[key] = value;
      else {
        fields.set(key, Array.isArray(value) ? 'many' : 'one');
        this.lists.set(`${node.$id}/${key}`, children.map((child) => this.#add(child, node.$id, key)));
      }
    }
    return node.$id;
  }

  list(parent: string | null, field: string): string[] {
    return this.lists.get(`${parent}/${field}`) ?? [];
  }

  children(id: string): string[] {
    return [...this.items.get(id)!.fields.keys()].flatMap((field) => this.list(id, field));
  }

  /** This node and everything in it, parents first. */
  within(id: string): string[] {
    return [id, ...this.children(id).flatMap((child) => this.within(child))];
  }

  /** Puts a node in a field, wherever it was before. Adds the field if its parent does not have it. */
  place(id: string, item: Item, index: number, form: Form): void {
    const old = this.items.get(id);
    if (old) this.lists.set(`${old.parent}/${old.field}`, this.list(old.parent, old.field).filter((other) => other !== id));
    const list = this.list(item.parent, item.field);
    list.splice(index, 0, id);
    this.lists.set(`${item.parent}/${item.field}`, list);
    this.items.set(id, item);
    const { fields } = this.items.get(item.parent!)!;
    if (!fields.has(item.field)) fields.set(item.field, form);
  }

  removeField(id: string, field: string): void {
    this.items.get(id)!.fields.delete(field);
    this.lists.delete(`${id}/${field}`);
  }

  remove(id: string): void {
    const { parent, field } = this.items.get(id)!;
    this.lists.set(`${parent}/${field}`, this.list(parent, field).filter((other) => other !== id));
    for (const each of this.within(id)) {
      this.items.get(each)!.fields.forEach((_, key) => this.lists.delete(`${each}/${key}`));
      this.items.delete(each);
    }
  }

  build(id = this.root): Node {
    const { values, fields, order } = this.items.get(id)!;
    const node: Record<string, unknown> = {};
    for (const key of new Set([...order, ...Object.keys(values), ...fields.keys()])) {
      if (fields.has(key)) {
        const children = this.list(id, key).map((child) => this.build(child));
        if (fields.get(key) === 'many') node[key] = children;
        else if (children.length) node[key] = children[0];
      } else if (values[key] !== undefined) node[key] = structuredClone(values[key]);
    }
    return node as Node;
  }
}

function isNode(value: unknown): value is Node {
  return value !== null && typeof value === 'object' && typeof (value as Node).$id === 'string';
}

function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every((key) => Object.hasOwn(b, key) && equal((a as Record<string, unknown>)[key], (b as Record<string, unknown>)[key]));
}

/** Whether a node has the same fields with the same values. Says nothing of the nodes in it. */
function sameFields(a: Item, b: Item): boolean {
  return equal(a.values, b.values) && equal(Object.fromEntries(a.fields), Object.fromEntries(b.fields));
}

/** The nodes that a side moved. In a reordered list, it is the fewest nodes that explain the new order. */
function movedNodes(base: Parts, side: Parts): Set<string> {
  const moved = new Set<string>();
  for (const [id, item] of side.items) {
    const before = base.items.get(id);
    if (before && (before.parent !== item.parent || before.field !== item.field)) moved.add(id);
  }
  for (const [key, list] of side.lists) {
    const before = new Map(base.lists.get(key)?.map((id, index) => [id, index]));
    const stayed = list.filter((id) => before.has(id));
    // The longest run of nodes still in their old order; the rest moved.
    const best = stayed.map((id, index) => ({ length: 1, previous: -1, id, index }));
    for (const entry of best) {
      for (const earlier of best.slice(0, entry.index)) {
        if (before.get(earlier.id)! < before.get(entry.id)! && earlier.length >= entry.length) {
          Object.assign(entry, { length: earlier.length + 1, previous: earlier.index });
        }
      }
    }
    let last = best.reduce<(typeof best)[number] | undefined>((longest, entry) => (!longest || entry.length > longest.length ? entry : longest), undefined);
    const unmoved = new Set<string>();
    for (; last; last = best[last.previous]) unmoved.add(last.id);
    stayed.filter((id) => !unmoved.has(id)).forEach((id) => moved.add(id));
  }
  return moved;
}

/** Without the texts that are left over from deleted nodes and notes. */
function inUse({ tree, texts, annotations }: Snapshot): Snapshot {
  const used = textsWithin(tree);
  annotations.forEach(({ body }) => used.add(body));
  return { tree, texts: new Map([...texts].filter(([id]) => used.has(id))), annotations };
}

export function merge(base: Snapshot, draft: Snapshot, incoming: Snapshot): Merged {
  return mergeExcept(new Set(), base, draft, incoming);
}

/**
 * Merges without some incoming changes, which turned out not to fit with the draft's.
 * Each is a node, which stays where the draft has it, or is left out if it is new; or
 * a field, as `node/field`, which keeps the draft's value.
 */
function mergeExcept(refused: ReadonlySet<string>, ...versions: [base: Snapshot, draft: Snapshot, incoming: Snapshot]): Merged {
  const [base, draft, incoming] = versions.map(inUse) as [Snapshot, Snapshot, Snapshot];
  const conflicts: Conflict[] = [];
  const [before, theirs, result] = [new Parts(base.tree), new Parts(incoming.tree), new Parts(draft.tree)];
  const ours = new Parts(draft.tree); // `result` starts as the draft and then changes.
  const [movedByDraft, movedByIncoming] = [movedNodes(before, ours), movedNodes(before, theirs)];

  const notes = { base: byId(base), draft: byId(draft), incoming: byId(incoming) };
  /** Texts whose words or notes a side changed. */
  const touched = (side: Snapshot, sideNotes: ReadonlyMap<string, PlacedAnnotation>) => {
    const texts = new Set([...side.texts].filter(([id, text]) => base.texts.get(id) !== text).map(([id]) => id));
    for (const id of new Set([...sideNotes.keys(), ...notes.base.keys()])) {
      const [old, now] = [notes.base.get(id), sideNotes.get(id)];
      if (!old || !now || old.resolved !== now.resolved || texts.has(now.body)) texts.add((now ?? old)!.text);
    }
    return texts;
  };
  const [draftTexts, incomingTexts] = [touched(draft, notes.draft), touched(incoming, notes.incoming)];
  const [draftUses, incomingUses] = [textsWithin(draft.tree), textsWithin(incoming.tree)];
  const changedItself = (id: string, side: Parts, moved: ReadonlySet<string>, texts: ReadonlySet<string>): boolean => {
    const [old, now] = [before.items.get(id), side.items.get(id)!];
    return !old || moved.has(id) || !sameFields(old, now) || [...textsWithin(now.values)].some((text) => texts.has(text));
  };

  const fieldConflict = (node: string, field: string) => {
    if (!conflicts.some((each) => each.kind === 'field' && each.node === node && each.field === field)) conflicts.push({ kind: 'field', node, field });
  };

  /** Reports the outermost deleted node that would have held an incoming change. */
  const lost = new Set<string>();
  const lose = (id: string) => {
    while (!before.items.has(id)) id = theirs.items.get(id)!.parent!;
    for (let parent = before.items.get(id)!.parent; parent && !ours.items.has(parent); parent = before.items.get(parent)!.parent) id = parent;
    lost.add(id);
  };

  const leftOut = new Set<string>();
  const clashing = new Set<string>();
  // Parents come before their children, and siblings are in order, so each node's
  // parent and the sibling it follows are already in place.
  for (const id of theirs.within(theirs.root)) {
    const now = theirs.items.get(id)!;
    const known = before.items.has(id);
    const current = result.items.get(id);
    if (!current && known) {
      if (changedItself(id, theirs, movedByIncoming, incomingTexts)) lose(id);
      continue;
    }
    if (current) mergeValues(id, before.items.get(id)?.values ?? {}, current.values, now.values);
    if (current && !movedByIncoming.has(id)) {
      // Both sides added it, for example because a scene was kept when an agent's work was undone.
      if (!known && (current.parent !== now.parent || current.field !== now.field)) conflicts.push({ kind: 'moved', node: id });
      continue;
    }

    if (refused.has(id) || !result.items.has(now.parent!)) {
      // A new node goes with what was deleted or refused. An old one stays where the draft has it.
      if (current) conflicts.push({ kind: 'moved', node: id });
      else if (refused.has(id) || leftOut.has(now.parent!)) leftOut.add(id);
      else lose(now.parent!);
      if (refused.has(id)) fieldConflict(now.parent!, now.field);
      continue;
    }
    const siblings = theirs.list(now.parent, now.field);
    const list = result.list(now.parent, now.field);
    const previous = siblings.slice(0, siblings.indexOf(id)).findLast((sibling) => list.includes(sibling));
    if (current && movedByDraft.has(id)) {
      const others = list.filter((other) => siblings.includes(other));
      const same = current.parent === now.parent && current.field === now.field && others[others.indexOf(id) - 1] === previous;
      if (!same) conflicts.push({ kind: 'moved', node: id });
      continue;
    }
    if (current && result.within(id).includes(now.parent!)) {
      conflicts.push({ kind: 'moved', node: id }); // It would end up inside itself.
      continue;
    }
    const rest = list.filter((other) => other !== id);
    result.place(id, current ? { ...current, parent: now.parent, field: now.field }
      : { ...now, values: { ...now.values }, fields: new Map(now.fields) }, previous ? rest.indexOf(previous) + 1 : 0, theirs.items.get(now.parent!)!.fields.get(now.field)!);
  }
  lost.forEach((node) => conflicts.push({ kind: 'deleted', node }));

  // Deletions come last, when everything that was moved out of the way has been.
  const deleted = new Set([...before.items.keys()].filter((id) => !theirs.items.has(id) && result.items.has(id)));
  for (const id of deleted) {
    if (!result.items.has(id) || deleted.has(result.items.get(id)!.parent!)) continue;
    const changed = result.within(id).some((each) => !deleted.has(each) || changedItself(each, ours, movedByDraft, draftTexts))
      || before.within(id).some((each) => !ours.items.has(each));
    if (changed) conflicts.push({ kind: 'kept', node: id });
    else result.remove(id);
  }

  // Now that every node is where it belongs, decide which fields hold nodes.
  for (const id of result.items.keys()) for (const field of fieldsOf(id)) mergeForm(id, field);
  if (clashing.size) return mergeExcept(new Set([...refused, ...clashing]), base, draft, incoming);

  function fieldsOf(id: string): Set<string> {
    return new Set([before, ours, theirs, result].flatMap((side) => [...side.items.get(id)?.fields.keys() ?? []]));
  }

  /** Decides whether a field holds one node, a list, or neither. Where the draft uses it for something else, that stays. */
  function mergeForm(id: string, field: string): void {
    const was = before.items.get(id)?.fields.get(field);
    const [is, next] = [ours, theirs].map((side) => (side.items.has(id) ? side.items.get(id)!.fields.get(field) : was));
    const nodes = result.list(id, field);
    const placed = nodes.filter((node) => !ours.list(id, field).includes(node));
    const { values, fields } = result.items.get(id)!;
    const used = (side: Parts) => side.items.get(id)!.fields.has(field) || side.items.get(id)!.values[field] !== undefined;
    const dropped = before.items.has(id) && ours.items.has(id) && used(before) && !used(ours);
    let form: Form | undefined;
    // A list that the draft removed comes back for what the incoming side added to it.
    if (dropped) form = placed.length && was === 'many' && next === 'many' ? 'many' : undefined;
    else if (was !== is) form = is;
    // The incoming side may change it, unless that leaves out something that the draft has there.
    else form = next === is || nodes.every((node) => theirs.list(id, field).includes(node)) ? next : is;

    const taken = values[field] !== undefined;
    if (placed.length && (taken || form !== next || (form === 'one' && nodes.length > 1))) {
      placed.forEach((node) => clashing.add(node));
      return;
    }
    if (taken && (form || dropped)) {
      if (nodes.length || form === is) {
        clashing.add(`${id}/${field}`);
        return;
      }
      form = undefined;
    }
    if ((form !== next && next !== was) || (form !== is && is !== was)) fieldConflict(id, field);
    if (form) fields.set(field, form);
    else result.removeField(id, field);
  }

  function mergeValues(node: string, old: Record<string, unknown>, values: Record<string, unknown>, wanted: Record<string, unknown>): void {
    const mine = { ...values };
    const fieldWith = (side: Record<string, unknown>, text: string) => Object.keys(side).find((field) => textsWithin(side[field]).has(text));
    /** Whether a side changed a text in this value that the other has nowhere. */
    const edited = (value: unknown, texts: ReadonlySet<string>, other: ReadonlySet<string>) =>
      [...textsWithin(value)].some((text) => texts.has(text) && !other.has(text));
    for (const field of new Set([...Object.keys(old), ...Object.keys(wanted)])) {
      const [was, is, next] = [old[field], mine[field], wanted[field]];
      if (equal(is, next) || (equal(was, next) && !edited(next, incomingTexts, draftUses))) continue;
      // The incoming side renamed the field that this text was in, and so did the draft, or it removed it.
      const elsewhere = [...textsWithin(next)].some((text) => {
        const from = fieldWith(old, text);
        return from !== undefined && from !== field && fieldWith(mine, text) !== from;
      });
      if (!equal(was, is) || elsewhere || edited(is, draftTexts, incomingUses) || refused.has(`${node}/${field}`)) {
        if (field !== '$slug') fieldConflict(node, field);
      } else if (next === undefined) delete values[field];
      else values[field] = next;
    }
    // A text leaves its old field only if it reached its new one.
    for (const [field, value] of Object.entries(mine)) {
      if (equal(value, values[field])) continue;
      for (const text of textsWithin(value)) {
        const to = fieldWith(wanted, text);
        if (to !== undefined && !textsWithin(values[to]).has(text)) clashing.add(`${node}/${field}`);
      }
    }
  }

  // Two nodes side by side can end up with the same slug. The draft's keeps it.
  for (const [key, list] of result.lists) {
    const slug = (id: string) => result.items.get(id)!.values.$slug as string | undefined;
    const original = (id: string) => ours.lists.get(key)?.includes(id) && ours.items.get(id)!.values.$slug === slug(id);
    for (const id of list) {
      const others = list.filter((other) => other !== id);
      if (slug(id) === undefined || original(id) || !others.some((other) => slug(other) === slug(id))) continue;
      result.items.get(id)!.values.$slug = freeSlug(slug(id)!, others.map((other) => slug(other)!));
    }
  }

  const tree = result.build();
  const texts = new Map<string, string>();
  const merged = new Map<string, MergedText>();
  const combined: string[] = [];
  const combine = (id: string): void => {
    const [old, is, next] = [base.texts.get(id), draft.texts.get(id), incoming.texts.get(id)];
    if (is === undefined || next === undefined) {
      texts.set(id, (is ?? next)!);
      return;
    }
    const outcome = old === undefined && is !== next
      ? wholeConflict(is, next)
      : mergeText(old ?? '', is, next);
    merged.set(id, outcome);
    texts.set(id, outcome.text);
    if (outcome.conflicts.length) conflicts.push({ kind: 'text', text: id, parts: outcome.conflicts });
    if (old !== is && old !== next && is !== next) combined.push(id);
  };
  const used = textsWithin(tree);
  used.forEach(combine);

  const annotations: PlacedAnnotation[] = [];
  for (const id of new Set([...notes.draft.keys(), ...notes.incoming.keys()])) {
    const [old, is, next] = [notes.base.get(id), notes.draft.get(id), notes.incoming.get(id)];
    const note = (is ?? next)!;
    if (!used.has(note.text)) continue; // Already reported, if it mattered.
    const edited = (side: Snapshot) => side.texts.get(note.body) !== base.texts.get(note.body);
    // A note is also missing if the scene it was on is, which is not the same as removing it.
    if (old && !(is && next) && (is ? incomingUses : draftUses).has(note.text)) {
      const conflict = edited(is ? draft : incoming);
      if (conflict) conflicts.push({ kind: 'note', annotation: id });
      if (!is || !conflict) continue;
    }
    combine(note.body);
    annotations.push({
      ...note, range: place(note.text, is, next),
      resolved: is && next && old ? (is.resolved === old.resolved ? next.resolved : is.resolved) : note.resolved,
    });
  }

  function place(text: string, is: PlacedAnnotation | undefined, next: PlacedAnnotation | undefined): TextRange | null {
    const change = merged.get(text);
    const move = (note: PlacedAnnotation | undefined, side: Snapshot, changes: readonly TextChange[] = []) =>
      note && mapAnchor({ range: note.range, touched: false }, changes, side.texts.get(text)!.length).range;
    const [fromDraft, fromIncoming] = [move(is, draft, change?.toDraft), move(next, incoming, change?.toIncoming)];
    if (!is) return fromIncoming ?? null;
    if (!is.range && notes.base.get(is.id)?.range) return null; // The draft deleted its words.
    // Whoever edited the text knows best where the note went.
    const edited = base.texts.get(text) !== incoming.texts.get(text);
    return (edited ? fromIncoming ?? fromDraft : fromDraft ?? fromIncoming) ?? null;
  }

  const changes = new Map([...merged].map(([id, { toDraft }]) => [id, toDraft] as const).filter(([, list]) => list.length));
  return { tree, texts, annotations, conflicts, combined, changes };
}

/** What happened to one node. A node that was moved and renamed appears twice. */
export type NodeChange =
  | { readonly op: 'insert' | 'move' | 'rename' | 'edit'; readonly node: string }
  | {
    readonly op: 'remove'; readonly node: string;
    /** What is gone, without anything that was moved out of it first. */
    readonly subtree: Node;
    readonly place: { readonly parent: string; readonly field: string; readonly after: string | null };
  };

/** What turned one tree into another. For nodes that were added or removed together, only the outermost. */
export function treeChanges(before: Tree, after: Tree): NodeChange[] {
  const [old, now] = [new Parts(before), new Parts(after)];
  const moved = movedNodes(old, now);
  const changes: NodeChange[] = [];
  for (const [node, item] of now.items) {
    const { parent, values } = item;
    const was = old.items.get(node);
    if (!was) {
      if (old.items.has(parent!)) changes.push({ op: 'insert', node });
      continue;
    }
    if (moved.has(node)) changes.push({ op: 'move', node });
    if (was.values.$slug !== values.$slug) changes.push({ op: 'rename', node });
    if (!sameFields({ ...was, values: { ...was.values, $slug: '' } }, { ...item, values: { ...values, $slug: '' } })) changes.push({ op: 'edit', node });
  }
  const removed = [...old.items].filter(([node, { parent }]) => !now.items.has(node) && now.items.has(parent!))
    .map(([node, { parent, field }]) => {
      const siblings = old.list(parent, field);
      return { node, place: { parent: parent!, field, after: siblings[siblings.indexOf(node) - 1] ?? null } };
    });
  for (const { node, place } of removed) {
    const left = new Parts(before);
    for (const each of left.within(node)) if (now.items.has(each) && left.items.has(each)) left.remove(each);
    changes.push({ op: 'remove', node, place, subtree: left.build(node) });
  }
  return changes;
}

/** Two different texts with nothing in common to compare them with. */
function wholeConflict(draft: string, incoming: string): MergedText {
  return {
    text: draft, conflicts: [{ base: '', draft, incoming, at: 0 }], toDraft: [],
    toIncoming: [{ from: 0, to: incoming.length, insert: draft }],
  };
}

function byId({ annotations }: Snapshot): Map<string, PlacedAnnotation> {
  return new Map(annotations.map((annotation) => [annotation.id, annotation]));
}
