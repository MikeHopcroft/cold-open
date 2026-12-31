import { assertValidProject, defaultSchema, typeFields } from '../../core/project.ts';
import type { ProjectModel } from '../../core/project.ts';

/**
 * Converts between a draft and the core's project model. A draft's tree is the
 * core's document with each text replaced by { "$text": <text ID> }.
 */

/** Any object with a $text names a text. The rest is the core's. */
export type Tree = Readonly<Record<string, unknown>>;

export type Node = Record<string, unknown> & { readonly $id: string; $slug?: string };

/** Where a collection member is. */
export interface Position {
  readonly parent: string;
  readonly field: string;
  readonly index: number;
}

export interface Entry {
  readonly node: Node;
  readonly type: string;
  readonly address: string;
  /** Absent for nodes outside a collection, such as the script. */
  readonly position?: Position;
}

/** Every node in a tree by $id, parents before children. */
export function indexTree(tree: Tree): Map<string, Entry> {
  const entries = new Map<string, Entry>();
  const visit = (node: Node, type: string, address: string, position?: Position): void => {
    entries.set(node.$id, { node, type, address, ...(position ? { position } : {}) });
    for (const [field, spec] of Object.entries(typeFields(defaultSchema, type))) {
      const value = node[field];
      const path = address ? `${address}/${field}` : field;
      if (spec.kind === 'node' && value) visit(value as Node, spec.type, path);
      if (spec.kind === 'collection' && Array.isArray(value)) {
        (value as Node[]).forEach((member, index) =>
          visit(member, spec.type, `${path}/${member.$slug}`, { parent: node.$id, field, index }));
      }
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

/** A copy with every text field changed. */
function mapTexts(tree: Tree, change: (value: unknown, node: string, field: string) => unknown): Record<string, unknown> {
  const copy = structuredClone(tree) as Record<string, unknown>;
  for (const [id, { node, type }] of indexTree(copy)) {
    for (const [field, spec] of Object.entries(typeFields(defaultSchema, type))) {
      if (spec.kind === 'text' && node[field] !== undefined) node[field] = change(node[field], id, field);
    }
  }
  return copy;
}

/** The core's model of a draft. Structural edits do not depend on the text, so they can leave it out. */
export function toModel(tree: Tree, read: (text: string) => string = () => ''): ProjectModel {
  return { document: mapTexts(tree, (value) => read((value as { $text: string }).$text)), files: new Map() };
}

/** A tree for a model. Fields that `before` also has keep their text IDs, and the rest get new ones. */
export function toTree(model: ProjectModel, before?: Tree): { tree: Tree; texts: Map<string, string> } {
  const known = new Map<string, string>();
  if (before) mapTexts(before, (value, node, field) => { known.set(`${node}/${field}`, (value as { $text: string }).$text); return value; });
  const texts = new Map<string, string>();
  const tree = mapTexts(model.document, (value, node, field) => {
    let id = known.get(`${node}/${field}`);
    if (!id) {
      id = crypto.randomUUID();
      texts.set(id, typeof value === 'string' ? value
        : model.files.get(`files/${node.slice(0, 2)}/${node}/${(value as { $file: string }).$file}`)!);
    }
    return { $text: id };
  });
  return { tree, texts };
}

/** Throws unless the core accepts the draft, and each text belongs to exactly one field. */
export function assertValidDraft(tree: Tree, read: (text: string) => string): void {
  assertValidProject(toModel(tree, read));
  const seen = new Set<string>();
  mapTexts(tree, (value) => {
    const { $text } = value as { $text: string };
    if (seen.has($text)) throw new Error(`Text ${$text} belongs to two fields.`);
    seen.add($text);
    return value;
  });
}
