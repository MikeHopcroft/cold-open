import { diff } from '@codemirror/merge';
import type { TextChange } from '../../core/annotations.ts';

/**
 * Merges two sets of changes to one text. It compares whole words, so that two
 * changes to one word conflict instead of being mixed letter by letter. Where both
 * sides changed the same words, the draft's are kept.
 */

export interface TextConflict {
  readonly base: string;
  /** What was kept. */
  readonly draft: string;
  readonly incoming: string;
  /** Where it is in the merged text. */
  readonly at: number;
}

export interface MergedText {
  readonly text: string;
  readonly conflicts: readonly TextConflict[];
  /** What turns the draft's text into the merged text. */
  readonly toDraft: readonly TextChange[];
  /** What turns the incoming text into the merged text. */
  readonly toIncoming: readonly TextChange[];
}

/** Changes with fewer unchanged words than this between them count as one, so that a rewritten sentence is not mixed with someone else's. */
const wordsApart = 3;

const token = /[\p{L}\p{N}\p{M}]+(?:['’][\p{L}\p{N}\p{M}]+)*|[^]/gu;
const blankLine = /\n\s*\n/;
const countWords = (text: string): number => text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)?.length ?? 0;

/** The changed words. Changes with fewer than `apart` words between them become one. */
function wordChanges(before: string, after: string, apart: number): TextChange[] {
  if (before === after) return [];
  // Each distinct token becomes one character, so that a character diff compares words.
  const codes = new Map<string, string>();
  const encode = (text: string) => {
    const starts: number[] = [];
    let encoded = '';
    for (const { 0: word, index } of text.matchAll(token)) {
      let code = codes.get(word);
      if (!code) {
        const number = codes.size + 1;
        // Skips the codes that only have a meaning in pairs.
        codes.set(word, code = String.fromCharCode(number < 0xD800 ? number : number + 0x800));
      }
      starts.push(index);
      encoded += code;
    }
    return { encoded, starts: [...starts, text.length] };
  };
  const [a, b] = [encode(before), encode(after)];
  if (codes.size > 0xF7FF) return [{ from: 0, to: before.length, insert: after }];

  const changes: { from: number; to: number; fromB: number; toB: number }[] = [];
  for (const { fromA, toA, fromB, toB } of diff(a.encoded, b.encoded)) {
    const next = { from: a.starts[fromA]!, to: a.starts[toA]!, fromB: b.starts[fromB]!, toB: b.starts[toB]! };
    const last = changes.at(-1);
    const between = last && before.slice(last.to, next.from);
    if (last && apart && !blankLine.test(between!) && countWords(between!) < apart) Object.assign(last, { to: next.to, toB: next.toB });
    else changes.push(next);
  }
  return changes.map(({ from, to, fromB, toB }) => ({ from, to, insert: after.slice(fromB, toB) }));
}

function applyChanges(text: string, changes: readonly TextChange[], from: number, to: number): string {
  let result = '';
  for (const change of changes) {
    result += text.slice(from, change.from) + change.insert;
    from = change.to;
  }
  return result + text.slice(from, to);
}

/** Whether two changes that touch would leave no gap between their words. Two that only add need a space or line break, so that they read as separate. */
function runTogether(base: string, first: TextChange, second: TextChange): boolean {
  const left = first.insert.at(-1) ?? base[first.from - 1] ?? ' ';
  const right = second.insert[0] ?? base[second.to] ?? ' ';
  const bothAdd = first.from === first.to && second.from === second.to;
  return bothAdd ? !/\s/.test(left + right) : /[\p{L}\p{N}]/u.test(left) && /[\p{L}\p{N}]/u.test(right);
}

export function mergeText(base: string, draft: string, incoming: string): MergedText {
  /** Changes that touch the same words, or one change on its own. */
  interface Group { from: number; to: number; readonly draft: TextChange[]; readonly incoming: TextChange[] }
  const groups: Group[] = [];
  const all = [
    ...wordChanges(base, draft, wordsApart).map((change) => ({ side: 'draft' as const, change })),
    ...wordChanges(base, incoming, wordsApart).map((change) => ({ side: 'incoming' as const, change })),
  ].sort((a, b) => a.change.from - b.change.from || a.change.to - b.change.to); // The sort is stable, so the draft's come first.
  for (const { side, change } of all) {
    const last = groups.at(-1);
    const [other] = last && !last[side].length ? [...last.draft, ...last.incoming].slice(-1) : [];
    const same = other?.from === change.from && other.to === change.to && other.insert === change.insert;
    const mixed = other?.to === change.from && runTogether(base, other, change);
    if (last && (same || mixed || change.from < last.to)) {
      last.to = Math.max(last.to, change.to);
      last[side].push(change);
    } else {
      groups.push({ from: change.from, to: change.to, draft: [], incoming: [], [side]: [change] });
    }
  }

  let text = '';
  let [end, draftShift, incomingShift] = [0, 0, 0];
  const conflicts: TextConflict[] = [];
  const toDraft: TextChange[] = [];
  const toIncoming: TextChange[] = [];
  for (const group of groups) {
    const { from, to } = group;
    text += base.slice(end, from);
    end = to;
    const words = {
      base: base.slice(from, to), draft: applyChanges(base, group.draft, from, to), incoming: applyChanges(base, group.incoming, from, to),
    };
    // Notes follow the exact changes, so that they stay on words that did not change.
    const exact = (shift: number, now: string, next: string) => wordChanges(now, next, 0)
      .map((change) => ({ ...change, from: from + shift + change.from, to: from + shift + change.to }));
    if (!group.draft.length) {
      toDraft.push(...exact(draftShift, words.draft, words.incoming));
      text += words.incoming;
    } else {
      if (words.draft !== words.incoming) {
        toIncoming.push(...exact(incomingShift, words.incoming, words.draft));
        if (group.incoming.length) conflicts.push({ ...words, at: text.length });
      }
      text += words.draft;
    }
    draftShift += words.draft.length - (to - from);
    incomingShift += words.incoming.length - (to - from);
  }
  return { text: text + base.slice(end), conflicts, toDraft, toIncoming };
}
