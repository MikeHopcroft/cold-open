import { ChangeSet } from '@codemirror/state';

/**
 * Maps annotation ranges through text changes, following the annotation
 * contract in schema.md. Adapted from applyTextChanges in
 * spikes/text-editing-annotations/text.ts, which proved these rules with
 * CodeMirror's change sets.
 */

export interface TextRange {
  readonly from: number;
  readonly to: number;
}

/** Replace `from`-`to` of the old text with `insert`; offsets are UTF-16 code units. */
export interface TextChange extends TextRange {
  readonly insert: string;
}

export interface Anchor {
  readonly range: TextRange | null;
  readonly touched: boolean;
}

/**
 * Maps one anchor through non-overlapping changes to a text of `length` code units:
 * - insertions at either boundary stay outside; strictly interior ones join;
 * - replacing part of the anchored text clips to what survives and sets touched;
 * - replacing all of it detaches the anchor (range null, touched), even when
 *   the replacement is identical text.
 * A detached anchor stays detached.
 */
export function mapAnchor(anchor: Anchor, changes: readonly TextChange[], length: number): Anchor {
  const range = anchor.range;
  if (range === null) return anchor;
  let removed = 0;
  let touched = anchor.touched;
  for (const change of changes) {
    const overlap = Math.max(0, Math.min(range.to, change.to) - Math.max(range.from, change.from));
    removed += overlap;
    if (overlap > 0 || (change.from === change.to && range.from < change.from && change.from < range.to)) touched = true;
  }
  if (removed === range.to - range.from) return { range: null, touched: true };
  const set = ChangeSet.of([...changes].sort((a, b) => a.from - b.from || a.to - b.to), length, '\n');
  const from = set.mapPos(range.from, 1);
  const to = set.mapPos(range.to, -1);
  if (from >= to) throw new Error('A surviving annotation must keep a nonempty range.');
  return { range: { from, to }, touched };
}
