/**
 * Shared text matching for search, replaceText, and annotate. Queries and text
 * are folded through the equivalence table below, matched, and mapped back to
 * exact half-open UTF-16 ranges in the original text. Case is not folded.
 */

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

/** Invisible characters that are ignored when matching. */
export const ignored = '\u00AD\u200B\u200C\u200D\u2060\uFEFF';

/** Characters outside ASCII that deliberately match only themselves. */
export const literal = '\u00E6\u0153\u00C6\u0152';

const canonical = new Map<string, string>();
for (const { canonical: target, members } of characterClasses) {
  for (const member of members) canonical.set(member, target);
}
const ellipses = [...sequences.filter(([, target]) => target === '\u2026').map(([spelling]) => spelling), '\u2026'];

export interface Folded {
  readonly text: string;
  readonly starts: readonly number[];
  readonly ends: readonly number[];
  /** Whether each folded UTF-16 unit begins or ends the output of one source span. */
  readonly first: readonly boolean[];
  readonly last: readonly boolean[];
}

export function fold(source: string): Folded {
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
  let i = 0;
  outer: while (i < source.length) {
    for (const [spelling, target] of sequences) {
      if (source.startsWith(spelling, i)) {
        emit(target, i, i + spelling.length);
        i += spelling.length;
        continue outer;
      }
    }
    const char = String.fromCodePoint(source.codePointAt(i)!);
    if (ignored.includes(char)) {
      i += char.length;
      continue;
    }
    if (/\s/u.test(char)) {
      let end = i + char.length;
      while (end < source.length && (/\s/u.test(source[end]!) || ignored.includes(source[end]!))) end++;
      // Whitespace before an ellipsis is optional: "herself . . . And" matches "herself... And".
      if (!ellipses.some((spelling) => source.startsWith(spelling, end))) emit(' ', i, end);
      i = end;
      continue;
    }
    emit(canonical.get(char) ?? (literal.includes(char) ? char : char.normalize('NFKC')), i, i + char.length);
    i += char.length;
  }
  return { text, starts, ends, first, last };
}

export interface TextMatch {
  readonly from: number;
  readonly to: number;
}

/** Non-overlapping matches of `query` in `text`, in order, as ranges in the original text. */
export function findAll(text: string, query: string, folded: Folded = fold(text)): TextMatch[] {
  const needle = fold(query).text;
  if (!needle) return [];
  const matches: TextMatch[] = [];
  let at = folded.text.indexOf(needle);
  while (at !== -1) {
    const end = at + needle.length - 1;
    if (folded.first[at] && folded.last[end]) {
      matches.push({ from: folded.starts[at]!, to: folded.ends[end]! });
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
