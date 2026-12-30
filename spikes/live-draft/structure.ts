import { applyBatch } from '../../core/edit.ts';
import { assertValidProject, defaultSchema, deriveSlug, isValidSlug, maxSegmentLength, ProjectError, typeFields } from '../../core/project.ts';
import type { Tree } from './store.ts';
import { indexTree, nodesWithin, toModel, toTree } from './tree.ts';
import type { Entry, Node } from './tree.ts';

/**
 * Structural edits: what a browser can ask for, and whether it conflicts with
 * what others did since. Requests name nodes by $id. The core applies the edit
 * and validates the result.
 */

export interface Place {
  readonly parent: string;
  readonly field: string;
  /** The sibling to follow, or null for the start. */
  readonly after: string | null;
}

export type Change =
  | { readonly op: 'insert'; readonly to: Place; readonly texts?: Readonly<Record<string, string>> }
  | { readonly op: 'move'; readonly node: string; readonly to: Place }
  | { readonly op: 'rename'; readonly node: string; readonly slug: string }
  | { readonly op: 'remove'; readonly node: string; readonly confirmed?: boolean }
  | { readonly op: 'restore'; readonly node: string; readonly to?: Place };

export interface Request {
  /** The same for every attempt, so that a repeated request changes nothing. */
  readonly id: string;
  /** The tree revision that the author was looking at. */
  readonly seen: number;
  readonly change: Change;
}

export type Reason =
  | 'moved' | 'renamed' | 'deleted' | 'neighbor' | 'destination' | 'typing' | 'changed-inside' | 'replaced' | 'invalid';

export interface Refusal {
  readonly reason: Reason;
  readonly message: string;
  /** Who made the conflicting change. */
  readonly by?: string;
  /** A deleted node that the author could restore first. */
  readonly restore?: string;
}

export type Outcome =
  | { readonly done: true; readonly revision: number; readonly node: string }
  | { readonly done: false; readonly refusal: Refusal };

/** One structural edit in the log. `op` is 'version' when a whole version was restored. */
export interface LogEntry {
  readonly revision: number;
  readonly author: string;
  readonly op: Change['op'] | 'version';
  readonly node: string | null;
}

export interface Deleted {
  readonly node: string;
  readonly subtree: Node;
  readonly place: Place;
  readonly author: string;
}

/** What a browser needs to offer to restore something. */
export interface DeletedItem {
  readonly node: string;
  readonly author: string;
  /** The ID of the text that names it best, if it has one. */
  readonly label: string | undefined;
}

export function describeDeleted({ node, author, subtree }: Omit<Deleted, 'place'>): DeletedItem {
  const text = (subtree.title ?? subtree.name ?? subtree.text) as { $text: string } | undefined;
  return { node, author, label: text?.$text };
}

export interface Situation {
  readonly tree: Tree;
  /** Structural edits made after the revision that the author saw. */
  readonly since: readonly LogEntry[];
  readonly deleted: readonly Deleted[];
  /** Someone else who is typing in one of these texts. */
  readonly typing: (texts: ReadonlySet<string>) => string | undefined;
}

export type Decision =
  | { readonly refusal: Refusal }
  | {
    readonly node: string;
    /** Absent if nothing needs to change. */
    readonly tree?: Tree;
    /** New texts and their first contents. */
    readonly texts?: ReadonlyMap<string, string>;
    readonly removed?: Omit<Deleted, 'author'>;
  };

class Refused extends Error {
  readonly refusal: Refusal;
  constructor(refusal: Refusal) {
    super(refusal.message);
    this.refusal = refusal;
  }
}

export function decide(change: Change, situation: Situation): Decision {
  try {
    return apply(change, situation);
  } catch (error) {
    if (error instanceof Refused) return { refusal: error.refusal };
    if (error instanceof ProjectError) return { refusal: { reason: 'invalid', message: error.message } };
    throw error;
  }
}

function apply(change: Change, { tree, since, deleted, typing }: Situation): Decision {
  const entries = indexTree(tree);
  const refuse = (reason: Reason, message: string, more: Partial<Refusal> = {}): never => {
    throw new Refused({ reason, message, ...more });
  };
  const latest = (node: string, ...ops: LogEntry['op'][]) => since.findLast((entry) => entry.node === node && ops.includes(entry.op));

  const replaced = since.find((entry) => entry.op === 'version');
  if (replaced) refuse('replaced', `${replaced.author} restored an earlier version.`, { by: replaced.author });

  /** The deleted item that is, or holds, this node. */
  const deletion = (node: string) => deleted.find((item) => item.node === node) ?? deleted.find((item) => nodesWithin(item.subtree).has(node));
  const find = (node: string): Entry & { position: NonNullable<Entry['position']> } => {
    const entry = entries.get(node);
    if (!entry) {
      const item = deletion(node);
      return refuse('deleted', item ? `${item.author} deleted this.` : 'This no longer exists.', item ? { by: item.author, restore: item.node } : {});
    }
    const { position } = entry;
    return position ? { ...entry, position } : refuse('invalid', 'This cannot be moved, renamed, or deleted.');
  };
  const collection = ({ parent, field }: Pick<Place, 'parent' | 'field'>) => {
    const entry = entries.get(parent);
    if (!entry) {
      const item = deletion(parent);
      return refuse('destination', item ? `${item.author} deleted the place this was going to.` : 'The place this was going to no longer exists.',
        item ? { by: item.author, restore: item.node } : {});
    }
    const spec = typeFields(defaultSchema, entry.type)[field];
    if (spec?.kind !== 'collection') return refuse('invalid', `A ${entry.type} has no collection ${field}.`);
    return { address: entry.address ? `${entry.address}/${field}` : field, type: spec.type, members: entry.node[field] as Node[] };
  };
  /** The core's arguments for a place, if the neighbor is still where the author saw it. */
  const placement = (to: Place, members: readonly Node[]) => {
    if (to.after === null) return { atStart: true };
    const moved = latest(to.after, 'move', 'remove');
    if (moved || !members.some((member) => member.$id === to.after)) {
      refuse('neighbor', `${moved?.author ?? 'Someone'} moved or deleted the item this was to follow.`, moved ? { by: moved.author } : {});
    }
    return { after: entries.get(to.after)!.address };
  };
  const batch = (operations: unknown[]) => toTree(applyBatch(toModel(tree), defaultSchema, operations).model, tree);

  switch (change.op) {
    case 'insert': {
      const { address, type, members } = collection(change.to);
      const texts = change.texts ?? {};
      const value: Record<string, unknown> = { $slug: freeSlug(slugFor(texts.title ?? texts.name ?? '', `new-${type}`), members) };
      for (const [field, spec] of Object.entries(typeFields(defaultSchema, type))) {
        if (spec.kind === 'text' && (!spec.optional || texts[field] !== undefined)) value[field] = '';
        if (spec.kind === 'collection') value[field] = [];
      }
      const result = batch([{ op: 'insert', collection: address, value, ...placement(change.to, members) }]);
      const [node, entry] = [...indexTree(result.tree)].find(([id]) => !entries.has(id))!;
      const contents = new Map(Object.entries(texts).map(([field, text]) => {
        const reference = entry.node[field] as { $text?: string } | undefined;
        return reference?.$text ? [reference.$text, text] : refuse('invalid', `A ${type} has no text ${field}.`);
      }));
      return { node, tree: result.tree, texts: new Map([...result.texts, ...contents]) };
    }
    case 'move': {
      const { address, position, node } = find(change.node);
      const moved = latest(change.node, 'move');
      if (moved) refuse('moved', `${moved.author} just moved this.`, { by: moved.author });
      const to = collection(change.to);
      const others = to.members.filter((member) => member.$id !== change.node);
      const slug = freeSlug(node.$slug!, others);
      return { node: change.node, tree: batch([
        { op: 'move', node: address, toCollection: to.address, ...placement(change.to, to.members) },
        ...(slug !== node.$slug && position ? [{ op: 'setSlug', node: address, slug }] : []),
      ]).tree };
    }
    case 'rename': {
      const { address } = find(change.node);
      const renamed = latest(change.node, 'rename');
      if (renamed) refuse('renamed', `${renamed.author} just renamed this.`, { by: renamed.author });
      return { node: change.node, tree: batch([{ op: 'setSlug', node: address, slug: change.slug }]).tree };
    }
    case 'remove': {
      const { address, node, position } = find(change.node);
      const within = nodesWithin(node);
      if (!change.confirmed) {
        const added = since.findLast((entry) => entry.node !== change.node && within.has(entry.node!) && ['insert', 'move', 'restore'].includes(entry.op));
        if (added) refuse('changed-inside', `${added.author} just added something here. Delete it anyway?`, { by: added.author });
        const author = typing(textsWithin(node));
        if (author) refuse('typing', `${author} is typing here. Delete it anyway?`, { by: author });
      }
      const siblings = entries.get(position.parent)!.node[position.field] as Node[];
      return {
        node: change.node, tree: batch([{ op: 'remove', node: address }]).tree,
        removed: { node: change.node, subtree: node, place: { parent: position.parent, field: position.field, after: siblings[position.index - 1]?.$id ?? null } },
      };
    }
    case 'restore': {
      if (entries.has(change.node)) return { node: change.node };
      const item = deleted.find(({ node }) => node === change.node);
      if (!item) {
        const outer = deletion(change.node);
        return refuse('deleted', outer ? 'This was deleted together with what holds it. Restore that first.' : 'This cannot be restored.',
          outer ? { restore: outer.node } : {});
      }
      const place = change.to ?? item.place;
      // The core only inserts new nodes, so an old one is put back here and then validated.
      const next = structuredClone(tree) as Node;
      const { members } = collection(place);
      const target = indexTree(next).get(place.parent)!.node[place.field] as Node[];
      const after = place.after === null ? 0 : target.findIndex((member) => member.$id === place.after) + 1 || target.length;
      target.splice(after, 0, { ...item.subtree, $slug: freeSlug(item.subtree.$slug!, members) });
      assertValidProject(toModel(next));
      return { node: change.node, tree: next };
    }
  }
}

function textsWithin(value: unknown, found = new Set<string>()): Set<string> {
  if (value !== null && typeof value === 'object') {
    const { $text } = value as { $text?: unknown };
    if (typeof $text === 'string') found.add($text);
    else Object.values(value).forEach((item) => textsWithin(item, found));
  }
  return found;
}

function slugFor(title: string, fallback: string): string {
  try {
    return deriveSlug(title);
  } catch {
    return fallback;
  }
}

/** Authors never see slugs, so a clash is ours to resolve, not a reason to refuse. */
function freeSlug(wanted: string, siblings: readonly Node[]): string {
  const taken = new Set(siblings.map((sibling) => sibling.$slug));
  let slug = wanted;
  for (let number = 2; taken.has(slug); number++) {
    const ending = `-${number}`;
    let base = wanted.slice(0, maxSegmentLength - ending.length).replace(/-+$/, '');
    if (!isValidSlug(base + ending)) base = 'item';
    slug = base + ending;
  }
  return slug;
}
