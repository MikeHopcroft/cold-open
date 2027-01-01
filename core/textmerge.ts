import { diff } from '@codemirror/merge';
import type { TextChange } from './annotations.ts';
import { cutAfter, cutBefore, splitsPair } from './characters.ts';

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

/** The words, and the characters between them. Together they are the whole text. */
function tokens(text: string): string[] {
  const found: string[] = [];
  for (const { 0: part, index } of text.matchAll(token)) {
    // The pattern knows words, but not every character that is made of several parts, such as a flag.
    if (cutBefore(text, index) === index) found.push(part);
    else found.push(found.pop()! + part);
  }
  return found;
}

interface Encoded {
  readonly text: string;
  /** One character for each token. */
  readonly encoded: string;
  /** Where each token starts, and then the length of the text. */
  readonly starts: readonly number[];
}

interface Span { fromA: number; toA: number; fromB: number; toB: number }

/**
 * Compares close changes again. The library looks for the fewest changes, and may
 * line up a space where it could have lined up a word, which then looks deleted and
 * typed again. This keeps as many words as possible.
 */
function realign(a: Encoded, b: Encoded, changes: readonly Span[]): Span[] {
  const windows: Span[] = [];
  for (const { fromA, toA, fromB, toB } of changes) {
    const last = windows.at(-1);
    if (last && wordList(a.text.slice(a.starts[last.toA], a.starts[fromA])).length < wordsApart) Object.assign(last, { toA, toB });
    else windows.push({ fromA, toA, fromB, toB });
  }
  return windows.flatMap((window) => {
    const [rows, columns] = [window.toA - window.fromA, window.toB - window.fromB];
    if (!rows || !columns || rows * columns > 4_000_000) return changes.filter(({ fromA, toA }) => fromA >= window.fromA && toA <= window.toA).map((change) => ({ ...change }));
    // best[row][column] is the most that can be kept from there to the end of both.
    const width = columns + 1;
    const best = new Float64Array((rows + 1) * width);
    const value = (row: number) => (/[\p{L}\p{N}]/u.test(a.text[a.starts[window.fromA + row]!]!) ? 1 : 0.001);
    const equal = (row: number, column: number) => a.encoded[window.fromA + row] === b.encoded[window.fromB + column];
    for (let row = rows - 1; row >= 0; row--) {
      const kept = value(row);
      for (let column = columns - 1; column >= 0; column--) {
        best[row * width + column] = Math.max(best[(row + 1) * width + column]!, best[row * width + column + 1]!,
          equal(row, column) ? kept + best[(row + 1) * width + column + 1]! : 0);
      }
    }
    const spans: Span[] = [];
    let [row, column] = [0, 0];
    while (row < rows || column < columns) {
      const now = best[row * width + column]!;
      if (row < rows && column < columns && equal(row, column) && now === value(row) + best[(row + 1) * width + column + 1]!) {
        row++;
        column++;
        continue;
      }
      const span = { fromA: window.fromA + row, toA: 0, fromB: window.fromB + column, toB: 0 };
      while ((row < rows || column < columns) && !(row < rows && column < columns && equal(row, column)
        && best[row * width + column] === value(row) + best[(row + 1) * width + column + 1]!)) {
        if (row < rows && (column === columns || best[(row + 1) * width + column] === best[row * width + column])) row++;
        else column++;
      }
      spans.push({ ...span, toA: window.fromA + row, toB: window.fromB + column });
    }
    return spans;
  });
}

/** What turns one text into the other, in whole words. Each change is as small as it can be. */
export function wordChanges(before: string, after: string): TextChange[] {
  if (before === after) return [];
  // Each distinct token becomes one character, so that a character diff compares words.
  const codes = new Map<string, string>();
  const encode = (text: string): Encoded => {
    const starts: number[] = [];
    let encoded = '';
    let at = 0;
    for (const word of tokens(text)) {
      let code = codes.get(word);
      if (!code) {
        const number = codes.size + 1;
        // Skips the codes that only have a meaning in pairs.
        codes.set(word, code = String.fromCharCode(number < 0xD800 ? number : number + 0x800));
      }
      starts.push(at);
      at += word.length;
      encoded += code;
    }
    return { text, encoded, starts: [...starts, text.length] };
  };
  const [a, b] = [encode(before), encode(after)];
  if (codes.size > 0xF7FF) return [{ from: 0, to: before.length, insert: after }];

  return realign(a, b, diff(a.encoded, b.encoded)).map(({ fromA, toA, fromB, toB }) => ({
    from: a.starts[fromA]!, to: a.starts[toA]!, insert: after.slice(b.starts[fromB], b.starts[toB]),
  }));
}

/** Changes that are close enough together to count as one. */
interface Cluster {
  from: number;
  to: number;
  readonly parts: TextChange[];
}

function cluster(before: string, changes: readonly TextChange[]): Cluster[] {
  const clusters: Cluster[] = [];
  for (const change of changes) {
    const last = clusters.at(-1);
    const between = last && before.slice(last.to, change.from);
    if (last && !blankLine.test(between!) && wordList(between!).length < wordsApart) {
      last.to = change.to;
      last.parts.push(change);
    } else clusters.push({ from: change.from, to: change.to, parts: [change] });
  }
  return clusters;
}

function applyChanges(text: string, changes: readonly TextChange[], from: number, to: number): string {
  let result = '';
  for (const change of changes) {
    result += text.slice(from, change.from) + change.insert;
    from = change.to;
  }
  return result + text.slice(from, to);
}

const startsWithWord = (text: string): boolean => /^[\p{L}\p{N}\p{M}]/u.test(text);
// Not /[…]$/u: in Node 26.12 (V8 14.6), that misses a letter that is a surrogate pair, such as 𠮷.
const endsWithWord = (text: string): boolean => startsWithWord(text.slice(splitsPair(text, text.length - 1) ? -2 : -1));
const wordList = (text: string): string[] => text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? [];

/** One place where a text changed, with some of the words around it, to show to a person. */
export interface VisibleChange {
  readonly before: string;
  readonly removed: string;
  readonly added: string;
  readonly after: string;
}

export function visibleChanges(old: string, now: string, around = 40): VisibleChange[] {
  return cluster(old, wordChanges(old, now)).map(({ from, to, parts }) => ({
    before: old.slice(cutAfter(old, from - around), from), removed: old.slice(from, to),
    added: applyChanges(old, parts, from, to), after: old.slice(to, cutBefore(old, to + around)),
  }));
}

/** Whether all of an addition is already part of another. */
function holds(whole: string, part: string): boolean {
  const [words, wanted] = [wordList(whole), wordList(part)];
  return wanted.length > 0 && ` ${words.join(' ')} `.includes(` ${wanted.join(' ')} `);
}

/** Whether two additions have most of their words in common, so that using both would repeat them. */
function alike(first: string, second: string): boolean {
  const [short, long] = [wordList(first), wordList(second)].sort((a, b) => a.length - b.length) as [string[], string[]];
  const others = new Set(long);
  return short.length > 0 && short.filter((word) => others.has(word)).length * 2 > short.length;
}

/**
 * Whether two changes that touch cannot both be used: their words would run
 * together, or appear twice. Two that only add need a space or line break between
 * them, so that they read as separate.
 */
function collide(base: string, first: Cluster, second: Cluster): boolean {
  const [left, right] = [first, second].map(({ from, to, parts }) => applyChanges(base, parts, from, to)) as [string, string];
  const [before, after] = [left || base.slice(0, first.from), right || base.slice(second.to)];
  const spaced = !before || !after || /\s$/.test(before.slice(-1)) || /^\s/.test(after);
  const [firstAdds, secondAdds] = [first.from === first.to, second.from === second.to];
  if (firstAdds && secondAdds) return !spaced || alike(left, right);
  return (endsWithWord(before) && startsWithWord(after)) || (firstAdds && holds(right, left)) || (secondAdds && holds(left, right));
}

export function mergeText(base: string, draft: string, incoming: string): MergedText {
  const equal = (a: TextChange) => (b: TextChange) => a.from === b.from && a.to === b.to && a.insert === b.insert;
  const [ours, theirs] = [wordChanges(base, draft), wordChanges(base, incoming)];
  /** Clusters from both sides that touch the same words, or one on its own. */
  interface Group { from: number; to: number; last: Cluster; readonly draft: TextChange[]; readonly incoming: TextChange[] }
  const groups: Group[] = [];
  const all = [
    ...cluster(base, ours).map((each) => ({ side: 'draft' as const, each })),
    // What both changed in the same way is done already.
    ...cluster(base, theirs.filter((change) => !ours.some(equal(change)))).map((each) => ({ side: 'incoming' as const, each })),
  ].sort((a, b) => a.each.from - b.each.from || a.each.to - b.each.to); // The sort is stable, so the draft's come first.
  for (const { side, each } of all) {
    const group = groups.at(-1);
    const touching = group?.last.to === each.from && !group[side].length && collide(base, group.last, each);
    if (group && (touching || each.from < group.to)) {
      group.to = Math.max(group.to, each.to);
      group.last = each;
      group[side].push(...each.parts);
    } else {
      groups.push({ from: each.from, to: each.to, last: each, draft: [], incoming: [], [side]: [...each.parts] });
    }
  }

  const outcomes = groups.map((group) => {
    const { from, to } = group;
    const done = group.draft.filter((change) => theirs.some(equal(change)));
    const words = {
      base: base.slice(from, to), draft: applyChanges(base, group.draft, from, to),
      incoming: applyChanges(base, [...group.incoming, ...done].sort((a, b) => a.from - b.from || a.to - b.to), from, to),
    };
    // One side may only have added words that the other has too. If they are few, that may be a coincidence.
    const within = (parts: readonly TextChange[], whole: string) => parts.length > 0
      && parts.every((part) => part.from === part.to && wordList(part.insert).length >= wordsApart && holds(whole, part.insert));
    const extended = within(group.draft, words.incoming) && !within(group.incoming, words.draft);
    return {
      from, to, words, final: !group.draft.length || extended ? words.incoming : words.draft,
      settled: !group.draft.length || !group.incoming.length || extended || within(group.incoming, words.draft),
    };
  });

  // Additions on either side of deleted words can meet, so this keeps any two words from running together.
  const meet = (left: string | undefined, right: string | undefined) => Boolean(left && right) && endsWithWord(left!) && startsWithWord(right!);
  let left = '';
  outcomes.forEach((outcome, index) => {
    left = base.slice(outcomes[index - 1]?.to ?? 0, outcome.from) || left;
    const next = outcomes[index + 1];
    const right = base.slice(outcome.to, next?.from ?? base.length);
    if (meet(left, outcome.final || right)) outcome.final = ` ${outcome.final}`;
    left = outcome.final || left;
  });

  let text = '';
  let [end, draftShift, incomingShift] = [0, 0, 0];
  const conflicts: TextConflict[] = [];
  const toDraft: TextChange[] = [];
  const toIncoming: TextChange[] = [];
  for (const { from, to, words, final, settled } of outcomes) {
    text += base.slice(end, from);
    end = to;
    // Notes follow the exact changes, so that they stay on words that did not change.
    const exact = (shift: number, now: string, next: string) => wordChanges(now, next)
      .map((change) => ({ ...change, from: from + shift + change.from, to: from + shift + change.to }));
    if (!settled) conflicts.push({ ...words, draft: final, at: text.length });
    toDraft.push(...exact(draftShift, words.draft, final));
    toIncoming.push(...exact(incomingShift, words.incoming, final));
    text += final;
    draftShift += words.draft.length - (to - from);
    incomingShift += words.incoming.length - (to - from);
  }
  return { text: text + base.slice(end), conflicts, toDraft, toIncoming };
}
