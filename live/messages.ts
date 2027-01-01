import type { Tree } from '../core/merge.ts';
import type { Annotation } from './anchors.ts';

/**
 * Our own messages, sent beside the Yjs ones on the same connection.
 *
 * To confirm edits: a browser numbers its own edits. A checkpoint asks whether
 * everything up to an edit is stored, and the server answers only once it is.
 * Hocuspocus's "synced" signal cannot do this; see the findings of live-draft.
 *
 * To share the tree: a browser says which revision it has, and the server sends
 * the whole tree if it has a newer one, and again after every change. Annotations
 * are shared in the same way, with a revision of their own.
 */

export type FromBrowser =
  | { readonly type: 'checkpoint'; readonly edit: number }
  | { readonly type: 'hello'; readonly revision: number; readonly annotationRevision: number };

export type FromServer =
  | { readonly type: 'stored'; readonly edit: number }
  | { readonly type: 'tree'; readonly revision: number; readonly tree: Tree; /** Who changed it, if that is why it was sent. */ readonly by?: string }
  | { readonly type: 'annotations'; readonly revision: number; readonly annotations: readonly Annotation[] };

export function encode(message: FromBrowser | FromServer): string {
  return JSON.stringify(message);
}

/** Undefined unless it is a message that a browser may send, with everything that it needs. */
export function fromBrowser(text: string): FromBrowser | undefined {
  const value = parse(text);
  const count = (each: unknown): each is number => Number.isSafeInteger(each) && (each as number) >= 0;
  if (value?.type === 'checkpoint' && count(value.edit)) return { type: 'checkpoint', edit: value.edit };
  if (value?.type === 'hello' && count(value.revision) && count(value.annotationRevision)) {
    return { type: 'hello', revision: value.revision, annotationRevision: value.annotationRevision };
  }
  return undefined;
}

/** Browsers trust the server, but an older page may not know a newer message. */
export function fromServer(text: string): FromServer | undefined {
  return parse(text) as FromServer | undefined;
}

function parse(text: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return value !== null && typeof value === 'object' ? value as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}
