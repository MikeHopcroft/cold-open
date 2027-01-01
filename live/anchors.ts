import * as Y from 'yjs';
import type { TextRange } from '../core/annotations.ts';

/**
 * Where an annotation is attached, as two Yjs positions that stay with the
 * characters at its ends. They need no updating as people type.
 */
export interface Anchor {
  /** The text's ID. */
  readonly text: string;
  /** Relative positions as JSON, or null if the annotation is detached. */
  readonly start: string | null;
  readonly end: string | null;
}

/** An annotation in a live draft. */
export interface Annotation extends Anchor {
  readonly id: string;
  readonly author: string;
  /** The words it was attached to. */
  readonly quote: string;
  /** The ID of the text that holds the note itself. */
  readonly body: string;
  readonly resolved: boolean;
}

export function anchorAt(document: Y.Doc, text: string, range: TextRange | null): Anchor {
  if (!range) return { text, start: null, end: null };
  const position = (index: number, side: number) =>
    JSON.stringify(Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(document.getText(text), index, side)));
  // The start holds on to the first character and the end to the last, so typing at either edge stays outside.
  return { text, start: position(range.from, 0), end: position(range.to, -1) };
}

/**
 * The annotated range now, or null if nothing is left of it.
 *
 * Yjs can also follow deletions that were undone, and does so by default. But only
 * the browser that undid one can do that, so people would see different ranges.
 */
export function locate(document: Y.Doc, { text, start, end }: Anchor): TextRange | null {
  if (start === null || end === null) return null;
  const type = document.getText(text);
  const index = (position: string): number | undefined => {
    const found = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(JSON.parse(position)), document, false);
    return found?.type === type ? found.index : undefined;
  };
  const [from, to] = [index(start), index(end)];
  return from !== undefined && to !== undefined && from < to ? { from, to } : null;
}
