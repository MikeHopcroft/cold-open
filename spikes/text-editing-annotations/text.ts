import assert from 'node:assert/strict';
import { isDeepStrictEqual } from 'node:util';
import { ChangeSet, Text } from '@codemirror/state';
import type { Transaction } from '@codemirror/state';
import { validateId } from '../hydrate-immer-persist/model.ts';

export interface Range {
  readonly from: number;
  readonly to: number;
}

export interface TextChange extends Range {
  readonly insert: string;
}

export interface Annotation {
  readonly id: string;
  readonly body: string;
  readonly resolved: boolean;
  readonly range: Range | null;
  readonly touched: boolean;
  readonly source: {
    readonly version: string;
    readonly text: string;
    readonly from: number;
    readonly to: number;
  };
}

export interface TextDocument {
  readonly text: string;
  readonly annotations: readonly Annotation[];
}

export interface Receipt {
  readonly before: TextDocument;
  readonly after: TextDocument;
  readonly changes: readonly TextChange[];
  readonly inverse: readonly TextChange[];
}

export interface ViewIdentity {
  readonly viewId: string;
  readonly version: string;
}

export interface Match extends ViewIdentity, Range {
  readonly text: string;
  readonly prefix: string;
  readonly suffix: string;
}

export interface SearchResult extends ViewIdentity {
  readonly query: string;
  readonly matches: readonly Match[];
  readonly total: number;
  readonly coverage: 'complete' | 'limited';
}

export function normalizeText(text: string): string {
  assert.equal(typeof text, 'string', 'Expected text.');
  assert(!/[\uD800-\uDFFF]/u.test(text), 'Text must not contain lone UTF-16 surrogates.');
  return text.replace(/\r\n?/g, '\n');
}

function boundary(text: string, offset: number): boolean {
  const left = text.charCodeAt(offset - 1);
  const right = text.charCodeAt(offset);
  return !(left >= 0xD800 && left <= 0xDBFF && right >= 0xDC00 && right <= 0xDFFF);
}

function range(text: string, value: Range, empty = false): void {
  assert(Number.isSafeInteger(value.from) && Number.isSafeInteger(value.to)
    && value.from >= 0 && value.to <= text.length && (empty ? value.from <= value.to : value.from < value.to),
  'Invalid UTF-16 range.');
  assert(boundary(text, value.from) && boundary(text, value.to), 'A range must not split a surrogate pair.');
}

function record(value: unknown): asserts value is Record<string, unknown> {
  assert(value !== null && typeof value === 'object' && !Array.isArray(value), 'Expected an object.');
}

function storedRange(text: string, value: unknown): void {
  record(value);
  assert(typeof value.from === 'number' && typeof value.to === 'number', 'Expected numeric range offsets.');
  range(text, { from: value.from, to: value.to });
}

export function validateDocument(value: unknown): asserts value is TextDocument {
  record(value);
  assert(typeof value.text === 'string', 'Document text is required.');
  assert.equal(normalizeText(value.text), value.text, 'Stored document text must use LF newlines.');
  assert(Array.isArray(value.annotations), 'Expected annotation array.');
  const annotations: unknown[] = value.annotations;
  const ids = new Set<string>();
  for (const annotation of annotations) {
    record(annotation);
    assert(typeof annotation.id === 'string');
    validateId(annotation.id);
    assert(!ids.has(annotation.id), 'Duplicate annotation identity.');
    ids.add(annotation.id);
    assert(typeof annotation.body === 'string' && annotation.body.trim().length > 0, 'An annotation needs a body.');
    assert(typeof annotation.resolved === 'boolean' && typeof annotation.touched === 'boolean');
    if (annotation.range !== null) storedRange(value.text, annotation.range);
    record(annotation.source);
    assert(typeof annotation.source.version === 'string' && annotation.source.version.length > 0);
    assert(typeof annotation.source.text === 'string');
    assert.equal(normalizeText(annotation.source.text), annotation.source.text, 'Source text must use LF newlines.');
    storedRange(annotation.source.text, annotation.source);
    assert(annotation.range !== null || annotation.touched === true, 'Detached anchors must be marked touched.');
  }
}

export function createDocument(text: string): TextDocument {
  const document = { text: normalizeText(text), annotations: [] };
  validateDocument(document);
  return document;
}

function changesFrom(set: ChangeSet): TextChange[] {
  const changes: TextChange[] = [];
  set.iterChanges((from, to, _newFrom, _newTo, insert) => {
    changes.push({ from, to, insert: insert.toString() });
  }, true);
  return changes;
}

function receipt(before: TextDocument, after: TextDocument, set: ChangeSet): Receipt {
  validateDocument(after);
  return {
    before: structuredClone(before), after: structuredClone(after),
    changes: changesFrom(set), inverse: changesFrom(set.invert(Text.of(before.text.split('\n')))),
  };
}

export function applyTextChanges(document: TextDocument, input: readonly TextChange[]): Receipt {
  validateDocument(document);
  assert(input.length > 0, 'An edit needs at least one change.');
  const normalized = input.map((change) => {
    range(document.text, change, true);
    const insert = normalizeText(change.insert);
    assert(change.from !== change.to || insert.length > 0, 'Empty changes are not edits.');
    return { from: change.from, to: change.to, insert };
  }).sort((a, b) => a.from - b.from || a.to - b.to);
  normalized.forEach((current, index) => {
    const previous = normalized[index - 1];
    assert(!previous || (previous.to <= current.from && previous.from !== current.from),
      'Overlapping changes or coincident insertion starts are ambiguous.');
  });
  const set = ChangeSet.of(normalized, document.text.length, '\n');
  const changes = changesFrom(set);
  const text = set.apply(Text.of(document.text.split('\n'))).toString();
  const annotations = document.annotations.map((annotation): Annotation => {
    const anchor = annotation.range;
    if (anchor === null) return annotation;
    let removed = 0;
    let touched = annotation.touched;
    for (const change of changes) {
      const overlap = Math.max(0, Math.min(anchor.to, change.to) - Math.max(anchor.from, change.from));
      removed += overlap;
      if (overlap > 0 || (change.from === change.to && anchor.from < change.from && change.from < anchor.to)) {
        touched = true;
      }
    }
    if (removed === anchor.to - anchor.from) return { ...annotation, range: null, touched: true };
    const from = set.mapPos(anchor.from, 1);
    const to = set.mapPos(anchor.to, -1);
    assert(from < to, 'A surviving annotation must retain a nonempty range.');
    return { ...annotation, range: { from, to }, touched };
  });
  return receipt(document, { text, annotations }, set);
}

export function editorChanges(document: TextDocument, transaction: Transaction): TextChange[] {
  assert.equal(transaction.startState.doc.toString(), document.text, 'Editor transaction uses a different base document.');
  return changesFrom(transaction.changes);
}

export function annotate(
  document: TextDocument, version: string, id: string, anchor: Range, body: string,
): Receipt {
  validateDocument(document);
  range(document.text, anchor);
  const annotation: Annotation = {
    id, body, resolved: false, range: { ...anchor }, touched: false,
    source: { version, text: document.text, from: anchor.from, to: anchor.to },
  };
  return receipt(document, { ...document, annotations: [...document.annotations, annotation] },
    ChangeSet.empty(document.text.length));
}

export function resolve(document: TextDocument, id: string, resolved: boolean): Receipt {
  validateDocument(document);
  assert(document.annotations.some((annotation) => annotation.id === id), 'Annotation does not exist.');
  const annotations = document.annotations.map((annotation) => annotation.id === id ? { ...annotation, resolved } : annotation);
  return receipt(document, { ...document, annotations }, ChangeSet.empty(document.text.length));
}

export function undo(document: TextDocument, prior: Receipt): Receipt {
  validateDocument(document);
  validateDocument(prior.before);
  validateDocument(prior.after);
  assert(isDeepStrictEqual(document, prior.after), 'Undo receipt does not match the current text and annotation state.');
  const inverse = ChangeSet.of(prior.inverse, document.text.length, '\n');
  assert.equal(inverse.apply(Text.of(document.text.split('\n'))).toString(), prior.before.text,
    'Undo changes do not reconstruct the prior text.');
  // Inverse text changes alone cannot resurrect detached anchors or clear historical touched flags.
  return receipt(document, prior.before, inverse);
}

function context(text: string, from: number, to: number): string {
  if (!boundary(text, from)) from++;
  if (!boundary(text, to)) to--;
  return text.slice(from, to);
}

export function searchText(
  identity: ViewIdentity, document: TextDocument, query: string, limit = 20,
): SearchResult {
  validateDocument(document);
  query = normalizeText(query);
  assert(query.length > 0, 'Search needs a nonempty literal.');
  assert(Number.isSafeInteger(limit) && limit > 0, 'Search limit must be a positive integer.');
  const matches: Match[] = [];
  let total = 0;
  let from = document.text.indexOf(query);
  while (from !== -1) {
    const to = from + query.length;
    if (matches.length < limit) {
      matches.push({
        ...identity, from, to, text: query,
        prefix: context(document.text, Math.max(0, from - 24), from),
        suffix: context(document.text, to, Math.min(document.text.length, to + 24)),
      });
    }
    total++;
    from = document.text.indexOf(query, to);
  }
  return { ...identity, query, matches, total, coverage: matches.length === total ? 'complete' : 'limited' };
}

function checkIdentity(actual: ViewIdentity, expected: ViewIdentity): void {
  assert(actual.viewId === expected.viewId && actual.version === expected.version,
    'Search result belongs to a different view or version.');
}

export function replaceMatch(
  identity: ViewIdentity, document: TextDocument, match: Match, replacement: string,
): Receipt {
  checkIdentity(identity, match);
  range(document.text, match);
  assert.equal(document.text.slice(match.from, match.to), match.text, 'Expected match text no longer agrees.');
  return applyTextChanges(document, [{ from: match.from, to: match.to, insert: replacement }]);
}

export function replaceMatches(
  identity: ViewIdentity, document: TextDocument, result: SearchResult, replacement: string, expectedCount: number,
): Receipt {
  checkIdentity(identity, result);
  assert.equal(result.coverage, 'complete', 'An incomplete search cannot authorize replacing all matches.');
  assert(Number.isSafeInteger(expectedCount) && expectedCount > 0, 'Replacement needs a positive expected match count.');
  const actual = searchText(identity, document, result.query, Number.MAX_SAFE_INTEGER);
  assert.equal(actual.total, expectedCount, 'Search is absent or ambiguous for the expected match count.');
  assert(isDeepStrictEqual(actual, result), 'Search results do not match the current document.');
  return applyTextChanges(document, result.matches.map((match) => ({
    from: match.from, to: match.to, insert: replacement,
  })));
}
