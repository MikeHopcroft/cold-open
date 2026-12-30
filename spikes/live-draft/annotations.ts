import type * as Y from 'yjs';
import { locate } from './anchors.ts';
import type { Anchor, Range } from './anchors.ts';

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

/** An annotation in a version, where offsets are exact because the text never changes. */
export interface PlacedAnnotation extends Omit<Annotation, 'start' | 'end'> {
  readonly range: Range | null;
}

export type AnnotationChange =
  | { readonly op: 'annotate'; readonly id: string; readonly anchor: Anchor; readonly note: string }
  /** Attaches annotations to other words, for example after an undo. */
  | { readonly op: 'attach'; readonly anchors: Readonly<Record<string, Anchor>> }
  | { readonly op: 'resolve'; readonly id: string; readonly resolved: boolean }
  | { readonly op: 'unannotate'; readonly id: string };

/** What an author sees. */
export interface AnnotationView extends PlacedAnnotation {
  readonly words: string;
  /** The words are not what they were when the annotation was made. */
  readonly touched: boolean;
}

export function view(document: Y.Doc, { start, end, ...annotation }: Annotation): AnnotationView {
  const range = locate(document, { text: annotation.text, start, end });
  const words = range ? document.getText(annotation.text).toString().slice(range.from, range.to) : '';
  return { ...annotation, range, words, touched: words !== annotation.quote };
}
