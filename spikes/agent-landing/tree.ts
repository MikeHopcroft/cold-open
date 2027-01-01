import { assertValidProject, defaultSchema, textsWithin, typeFields } from '../../core/project.ts';
import type { ProjectModel } from '../../core/project.ts';

/** A draft's tree is the core's document, apart from its notes, which are kept beside it. */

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

/** The core's model of a draft. Structural edits do not depend on the text, so they can leave it out. */
export function toModel(tree: Tree, read: (text: string) => string = () => ''): ProjectModel {
  return { document: tree, texts: new Map([...textsWithin(tree)].map((id) => [id, read(id)])) };
}

/** Throws unless the core accepts the draft. */
export function assertValidDraft(tree: Tree, read: (text: string) => string): void {
  assertValidProject(toModel(tree, read));
}
