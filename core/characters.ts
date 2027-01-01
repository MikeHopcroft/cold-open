/**
 * The only code that decides whether a text is valid, and where it may be cut.
 * docs/architecture.md, "Characters", explains the rules.
 *
 * Positions are in UTF-16 code units, as they are in JavaScript, Yjs, and
 * CodeMirror. What a reader sees as one character, a cluster, can take many: two
 * for 🎭, eight for a family emoji, two for an e followed by a separate accent.
 */

const segmenter = new Intl.Segmenter('und', { granularity: 'grapheme' });

/**
 * Latin letters, and typographic dashes, quotes, and ellipses. None of them ever
 * joins a neighbor, except in a Windows line break, so most text needs no segmenter.
 */
const plain = /^[\0-\u02FF\u2010-\u2027]*$/;
const isPlain = (unit: number): boolean => unit < 0x300 || (unit >= 0x2010 && unit <= 0x2027);

/** With the u flag, the last class matches only half of a surrogate pair. */
const invalid = /[\r\0\uD800-\uDFFF]/u;

/** Whether every part of the system can hold this text and agree on the positions in it. */
export function isValidText(text: string): boolean {
  return !invalid.test(text);
}

/** Whether a position is inside a surrogate pair. Cutting there destroys the character. */
export function splitsPair(text: string, at: number): boolean {
  const [before, after] = [text.charCodeAt(at - 1), text.charCodeAt(at)];
  return before >= 0xD800 && before <= 0xDBFF && after >= 0xDC00 && after <= 0xDFFF;
}

/** The text's clusters, in order. */
export function clusters(text: string): string[] {
  if (plain.test(text) && !text.includes('\r')) return text.split('');
  return Array.from(segmenter.segment(text), ({ segment }) => segment);
}

/** The cluster that holds the code unit at `at`, or undefined if the text may be cut there. */
function clusterAcross(text: string, at: number): { readonly index: number; readonly segment: string } | undefined {
  if (at <= 0 || at >= text.length) return undefined;
  const [before, after] = [text.charCodeAt(at - 1), text.charCodeAt(at)];
  if (isPlain(before) && isPlain(after) && before !== 0x0D) return undefined;
  const cluster = segmenter.segment(text).containing(at)!;
  return cluster.index === at ? undefined : cluster;
}

/** The last position, up to `at`, where the text may be cut. */
export function cutBefore(text: string, at: number): number {
  return clusterAcross(text, at)?.index ?? Math.max(0, Math.min(at, text.length));
}

/** The first position, from `at` on, where the text may be cut. */
export function cutAfter(text: string, at: number): number {
  const cluster = clusterAcross(text, at);
  return cluster ? cluster.index + cluster.segment.length : Math.max(0, Math.min(at, text.length));
}
