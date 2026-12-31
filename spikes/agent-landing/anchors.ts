import * as Y from 'yjs';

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

export interface Range {
  readonly from: number;
  readonly to: number;
}

export function anchorAt(document: Y.Doc, text: string, { from, to }: Range): Anchor {
  const position = (index: number, side: number) =>
    JSON.stringify(Y.relativePositionToJSON(Y.createRelativePositionFromTypeIndex(document.getText(text), index, side)));
  // The start holds on to the first character and the end to the last, so typing at either edge stays outside.
  return { text, start: position(from, 0), end: position(to, -1) };
}

/**
 * The annotated range now, or null if nothing is left of it.
 *
 * Yjs can also follow deletions that were undone, and does so by default. But only
 * the browser that undid one can do that, so people would see different ranges.
 * `followUndo` is only for that browser, to find where to attach it again.
 */
export function locate(document: Y.Doc, { text, start, end }: Anchor, followUndo = false): Range | null {
  if (start === null || end === null) return null;
  const type = document.getText(text);
  const index = (position: string): number | undefined => {
    const found = Y.createAbsolutePositionFromRelativePosition(Y.createRelativePositionFromJSON(JSON.parse(position)), document, followUndo);
    return found?.type === type ? found.index : undefined;
  };
  const [from, to] = [index(start), index(end)];
  return from !== undefined && to !== undefined && from < to ? { from, to } : null;
}
