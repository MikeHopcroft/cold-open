/**
 * Shared text matching for search, replaceText, and annotate. Queries and text
 * are folded through the equivalence table below, matched, and mapped back to
 * exact half-open UTF-16 ranges in the original text. Case is not folded.
 */

import { clusters, cutAfter, cutBefore } from './characters.ts';

export interface CharacterClass {
  readonly name: string;
  readonly canonical: string;
  readonly members: string;
}

/** Characters within a class match each other. */
export const characterClasses: readonly CharacterClass[] = [
  { name: 'single quote', canonical: "'", members: "'\u2019\u2018\u201A\u201B\u2032`\u00B4" },
  { name: 'double quote', canonical: '"', members: '"\u201C\u201D\u201E\u201F\u2033' },
  { name: 'hyphen', canonical: '-', members: '-\u2010\u2011' },
  { name: 'dash', canonical: '\u2014', members: '\u2014\u2013\u2015\u2012' },
  { name: 'ellipsis', canonical: '\u2026', members: '\u2026' },
];

/** Multi-character spellings, longest first, that match a canonical character. */
export const sequences: readonly (readonly [string, string])[] = [
  ['. . .', '\u2026'],
  ['...', '\u2026'],
  ['--', '\u2014'],
];

/** Invisible characters that are ignored when matching. The last two choose between the plain and the emoji form of a symbol. */
export const ignored = '\u00AD\u200B\u200C\u200D\u2060\uFEFF\uFE0E\uFE0F';

/** Characters outside ASCII that deliberately match only themselves. */
export const literal = '\u00E6\u0153\u00C6\u0152';

const canonical = new Map<string, string>();
for (const { canonical: target, members } of characterClasses) {
  for (const member of members) canonical.set(member, target);
}
const ellipses = [...sequences.filter(([, target]) => target === '\u2026').map(([spelling]) => spelling), '\u2026'];

const invisible = new RegExp(`[${ignored}]`, 'gu');
const visible = (part: string): string => (part.length === 1 && part < '\u00AD' ? part : part.replace(invisible, ''));

export interface Folded {
  readonly text: string;
  readonly starts: readonly number[];
  readonly ends: readonly number[];
  /** Whether each folded UTF-16 unit begins or ends the output of one source span. */
  readonly first: readonly boolean[];
  readonly last: readonly boolean[];
}

export function fold(source: string, ignoreCase = false): Folded {
  let text = '';
  const starts: number[] = [];
  const ends: number[] = [];
  const first: boolean[] = [];
  const last: boolean[] = [];
  const emit = (value: string, start: number, end: number): void => {
    for (let k = 0; k < value.length; k++) {
      starts.push(start);
      ends.push(end);
      first.push(k === 0);
      last.push(k === value.length - 1);
    }
    text += value;
  };
  // By cluster, because an accent can only be combined together with its letter, and so
  // that a match never ends between them.
  const parts = clusters(source);
  const isSpace = (part: string | undefined) => part !== undefined && /^\s/u.test(part) && /^\s+$/u.test(visible(part));
  const spelled = (spelling: string, index: number) => {
    for (let k = 0; k < spelling.length; k++) if (parts[index + k] !== spelling[k]) return false;
    return true;
  };
  let at = 0;
  for (let i = 0; i < parts.length;) {
    const start = at;
    const sequence = sequences.find(([spelling]) => spelled(spelling, i));
    if (sequence) {
      const [spelling, target] = sequence;
      i += spelling.length;
      at += spelling.length;
      emit(target, start, at);
      continue;
    }
    const part = visible(parts[i]!);
    at += parts[i++]!.length;
    if (!part) continue;
    if (isSpace(part)) {
      while (i < parts.length && (isSpace(parts[i]) || !visible(parts[i]!))) at += parts[i++]!.length;
      // Whitespace before an ellipsis is optional: "herself . . . And" matches "herself... And".
      if (!ellipses.some((spelling) => spelled(spelling, i))) emit(' ', start, at);
      continue;
    }
    const folded = canonical.get(part.normalize('NFC')) ?? (literal.includes(part) ? part : part.normalize('NFKC'));
    emit(ignoreCase ? folded.toLowerCase() : folded, start, at);
  }
  return { text, starts, ends, first, last };
}

export interface TextMatch {
  readonly from: number;
  readonly to: number;
}

export interface MatchOptions {
  /** Default true. When false, letters match regardless of case. */
  readonly caseSensitive?: boolean;
  /** Default false. When true, a match may not continue a word at either end. */
  readonly wholeWord?: boolean;
}

const wordCharacter = /[\p{L}\p{N}\p{M}_]/u;

function isWordAt(text: string, index: number): boolean {
  return index >= 0 && index < text.length && wordCharacter.test(String.fromCodePoint(text.codePointAt(index)!));
}

function isWordBefore(text: string, index: number): boolean {
  if (index <= 0) return false;
  const low = text.charCodeAt(index - 1);
  const start = low >= 0xDC00 && low <= 0xDFFF && index >= 2 ? index - 2 : index - 1;
  return isWordAt(text, start);
}

/** Non-overlapping matches of `query` in `text`, in order, as ranges in the original text. */
export function findAll(text: string, query: string, options: MatchOptions = {}): TextMatch[] {
  const ignoreCase = options.caseSensitive === false;
  const folded = fold(text, ignoreCase);
  const needle = fold(query, ignoreCase).text;
  if (!needle) return [];
  const trimmed = query.trim();
  const checkStart = options.wholeWord && isWordAt(trimmed, 0);
  const checkEnd = options.wholeWord && isWordBefore(trimmed, trimmed.length);
  const matches: TextMatch[] = [];
  let at = folded.text.indexOf(needle);
  while (at !== -1) {
    const end = at + needle.length - 1;
    const from = folded.starts[at]!;
    const to = folded.ends[end]!;
    const aligned = folded.first[at] && folded.last[end];
    const whole = (!checkStart || !isWordBefore(text, from)) && (!checkEnd || !isWordAt(text, to));
    if (aligned && whole) {
      matches.push({ from, to });
      at = folded.text.indexOf(needle, end + 1);
    } else {
      at = folded.text.indexOf(needle, at + 1);
    }
  }
  return matches;
}

/** True when a query folds to nothing, so it cannot match anything. */
export function isBlankQuery(query: string): boolean {
  return fold(query).text.length === 0;
}

export interface Replacement {
  /** The text to insert in place of the match. */
  readonly text: string;
  /** The part of `replace` inserted as typed, and the matched text it replaced. */
  readonly inserted: string;
  readonly removed: string;
  /** Where `removed` lies within the match. */
  readonly from: number;
  readonly to: number;
  /** True when kept original text differs from the corresponding part of `replace`. */
  readonly keptOriginal: boolean;
}

/**
 * Builds the replacement for one match of `find`, keeping the matched text's
 * original form (typography, whitespace, line breaks) for the whole words at
 * the start and end that `find` and `replace` share, and inserting only the
 * changed middle as typed. Falls back to `replace` verbatim when the match
 * cannot be aligned with `find`.
 */
export function preserveUnchanged(matched: string, find: string, replace: string): Replacement {
  const verbatim = { text: replace, inserted: replace, removed: matched, from: 0, to: matched.length, keptOriginal: false };
  const m = fold(matched);
  const f = fold(find);
  const r = fold(replace);
  if (m.text !== f.text) return verbatim;
  // Unchanged means the caller typed the same thing in find and replace, not merely something equivalent.
  const same = (i: number, j: number) => f.text[i] === r.text[j]
    && find.slice(f.starts[i], f.ends[i]) === replace.slice(r.starts[j], r.ends[j]);
  const limit = Math.min(f.text.length, r.text.length);
  let prefix = 0;
  while (prefix < limit && same(prefix, prefix)) prefix++;
  // Shrink to a word boundary and to the end of a source span on every side.
  while (prefix > 0 && ((isWordBefore(f.text, prefix) && (isWordAt(f.text, prefix) || isWordAt(r.text, prefix)))
    || !m.last[prefix - 1] || !f.last[prefix - 1] || !r.last[prefix - 1])) prefix--;
  let suffix = 0;
  while (suffix < limit - prefix && same(f.text.length - 1 - suffix, r.text.length - 1 - suffix)) suffix++;
  const fStart = () => f.text.length - suffix;
  const rStart = () => r.text.length - suffix;
  while (suffix > 0 && ((isWordAt(f.text, fStart()) && (isWordBefore(f.text, fStart()) || isWordBefore(r.text, rStart())))
    || !m.first[fStart()] || !f.first[fStart()] || !r.first[rStart()])) suffix--;
  if (prefix === 0 && suffix === 0) return verbatim;
  const keptStart = prefix ? m.ends[prefix - 1]! : 0;
  const keptEnd = suffix ? m.starts[fStart()]! : matched.length;
  const typedStart = prefix ? r.ends[prefix - 1]! : 0;
  const typedEnd = suffix ? r.starts[rStart()]! : replace.length;
  const inserted = replace.slice(typedStart, typedEnd);
  return {
    text: matched.slice(0, keptStart) + inserted + matched.slice(keptEnd),
    inserted, removed: matched.slice(keptStart, keptEnd), from: keptStart, to: keptEnd,
    keptOriginal: matched.slice(0, keptStart) !== replace.slice(0, typedStart)
      || matched.slice(keptEnd) !== replace.slice(typedEnd),
  };
}

/** 1-based line number containing `offset`. */
export function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = text.indexOf('\n'); i !== -1 && i < offset; i = text.indexOf('\n', i + 1)) line++;
  return line;
}

/** Start of the line before the one containing `offset`, so excerpts can show a preceding line. */
function excerptStart(text: string, offset: number): number {
  const lineStart = text.lastIndexOf('\n', offset - 1) + 1;
  return lineStart === 0 ? 0 : text.lastIndexOf('\n', lineStart - 2) + 1;
}

/** End of the line after the one containing `offset`, so excerpts can show a following line. */
function excerptEnd(text: string, offset: number): number {
  const lineEnd = text.indexOf('\n', offset);
  if (lineEnd === -1) return text.length;
  const nextEnd = text.indexOf('\n', lineEnd + 1);
  return nextEnd === -1 ? text.length : nextEnd;
}

/** A match with its line and up to `chars` of context, reaching at most one line before and after. */
export function excerpt(text: string, { from, to }: TextMatch, chars = 40): {
  line: number; before: string; match: string; after: string;
} {
  return {
    line: lineOf(text, from),
    before: text.slice(Math.max(excerptStart(text, from), cutAfter(text, from - chars)), from),
    match: text.slice(from, to),
    after: text.slice(to, Math.min(excerptEnd(text, to), cutBefore(text, to + chars))),
  };
}
