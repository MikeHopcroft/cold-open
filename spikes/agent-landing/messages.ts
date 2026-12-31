import type { RunView } from './agents.ts';
import type { Annotation, AnnotationChange } from './annotations.ts';
import type { DeletedItem, Outcome, Request } from './structure.ts';
import type { Tree } from './tree.ts';

/**
 * Our own messages, sent beside the Yjs ones.
 *
 * To confirm edits: a client numbers its own edits. A checkpoint asks whether
 * everything up to an edit is stored, and the server answers only once it is.
 * Hocuspocus's "synced" signal cannot do this; see the findings of live-draft.
 *
 * To share the tree: a client says which revision it has, and the server sends
 * the whole tree if it has a newer one, and again after every change. Annotations
 * are shared in the same way, with a revision of their own.
 */
export type Message =
  | { readonly type: 'checkpoint'; readonly edit: number }
  | { readonly type: 'stored'; readonly edit: number }
  | { readonly type: 'hello'; readonly revision: number; readonly annotationRevision: number }
  | { readonly type: 'tree'; readonly revision: number; readonly tree: Tree; readonly deleted: readonly DeletedItem[];
    readonly by?: string; readonly op?: string }
  | { readonly type: 'annotations'; readonly revision: number; readonly annotations: readonly Annotation[] }
  /** Every agent run in this draft, whenever one changes. */
  | { readonly type: 'runs'; readonly runs: readonly RunView[] }
  | { readonly type: 'request'; readonly request: Request }
  | { readonly type: 'annotation'; readonly request: string; readonly change: AnnotationChange }
  | { readonly type: 'reply'; readonly request: string; readonly outcome: Outcome };

const types = new Set<unknown>(['checkpoint', 'stored', 'hello', 'tree', 'annotations', 'runs', 'request', 'annotation', 'reply'] satisfies Message['type'][]);

export function encode(message: Message): string {
  return JSON.stringify(message);
}

/** Checks only the type. A real server must also check the contents, which come from a browser. */
export function decode(text: string): Message | undefined {
  try {
    const value = JSON.parse(text) as Partial<Message> | null;
    if (types.has(value?.type)) return value as Message;
  } catch {
    // Not one of ours.
  }
  return undefined;
}
