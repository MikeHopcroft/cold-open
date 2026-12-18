import { randomUUID } from 'node:crypto';
import { mapAnchor } from './annotations.ts';
import type { TextChange } from './annotations.ts';
import {
  assertValidProject, deriveSlug, isValidSlug, ProjectError, resolveAddress, textFilePath, textVersion, typeFields,
  validateProject, walkProject,
} from './project.ts';
import type { ProjectModel, Resolved, Schema } from './project.ts';
import { excerpt, findAll, isBlankQuery, preserveUnchanged } from './textmatch.ts';
import type { TextMatch } from './textmatch.ts';

/**
 * Applies an edit batch to a copy of a project. Every address resolves against
 * the batch's base revision; operations apply in order to the copy; the final
 * state is validated once. The base model is never modified.
 */

export interface BatchResult {
  readonly model: ProjectModel;
  readonly notes: readonly string[];
}

type Args = Record<string, unknown>;
type FieldTarget = Extract<Resolved, { kind: 'textField' | 'valueField' }>;

const supported = ['replaceText', 'setField', 'retitle', 'annotate', 'setSlug', 'freshenSlug'];
const planned = ['insert', 'move', 'remove'];
const candidateLimit = 5;
const curly = /[\u2018\u2019\u201C\u201D]/;
const straight = /['"]/;

function invalid(message: string, details: Args = {}): ProjectError {
  return new ProjectError('invalid_argument', message, details);
}

function string(op: Args, name: string): string {
  if (typeof op[name] !== 'string') throw invalid(`${String(op.op)} requires ${name} as a string.`);
  return op[name] as string;
}

function allowOnly(op: Args, names: readonly string[]): void {
  const unknown = Object.keys(op).filter((key) => key !== 'op' && !names.includes(key));
  if (unknown.length) throw invalid(`Unknown argument(s) for ${String(op.op)}: ${unknown.join(', ')}.`, { allowed: names });
}

/** Index of every node object in a document by $id. */
function indexNodes(value: unknown, index = new Map<string, Record<string, unknown>>()): Map<string, Record<string, unknown>> {
  if (Array.isArray(value)) {
    for (const item of value) indexNodes(item, index);
  } else if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.$id === 'string') index.set(record.$id, record);
    for (const child of Object.values(record)) indexNodes(child, index);
  }
  return index;
}

class Draft {
  readonly document: Record<string, unknown>;
  readonly files: Map<string, string>;
  readonly #nodes: Map<string, Record<string, unknown>>;

  constructor(base: ProjectModel) {
    this.document = structuredClone(base.document);
    this.files = new Map(base.files);
    this.#nodes = indexNodes(this.document);
  }

  /** The draft's node object with this identity. */
  node(id: string): Record<string, unknown> {
    return this.#nodes.get(id)!;
  }

  /** The object holding a field, and the field's key, located by owner identity. */
  #slot(target: FieldTarget): { container: Record<string, unknown>; key: string } {
    let container = this.#nodes.get(target.owner.id)!;
    const path = [...target.fieldPath];
    const key = path.pop()!;
    for (const step of path) container = container[step] as Record<string, unknown>;
    return { container, key };
  }

  getText(target: FieldTarget): string {
    const { container, key } = this.#slot(target);
    const value = container[key];
    if (typeof value === 'string') return value;
    return this.files.get(textFilePath(target.owner.id, target.fieldPath, (value as { $file: string }).$file))!;
  }

  setText(target: FieldTarget, text: string): void {
    const { container, key } = this.#slot(target);
    const value = container[key];
    if (typeof value === 'string') container[key] = text;
    else this.files.set(textFilePath(target.owner.id, target.fieldPath, (value as { $file: string }).$file), text);
  }

  getValue(target: FieldTarget): unknown {
    const { container, key } = this.#slot(target);
    return container[key];
  }

  setValue(target: FieldTarget, value: unknown): void {
    const { container, key } = this.#slot(target);
    container[key] = structuredClone(value);
  }
}

function field(base: ProjectModel, schema: Schema, address: string, accepted: readonly ('textField' | 'valueField')[]): FieldTarget {
  const target = resolveAddress(base, address, schema);
  if (!accepted.includes(target.kind as never)) {
    throw new ProjectError('wrong_kind', `Expected a ${accepted.join(' or ')} address, not a ${target.kind}.`,
      { address, expected: accepted, actual: target.kind });
  }
  return target as FieldTarget;
}

/**
 * Applies changes to a text field and maps the annotations on that field
 * through them (see annotations.ts). Every text edit goes through here.
 */
function changeText(draft: Draft, target: FieldTarget, changes: readonly TextChange[]): void {
  const effective = changes.filter((change) => change.from !== change.to || change.insert !== '');
  if (!effective.length) return;
  const before = draft.getText(target);
  let after = before;
  for (const change of [...effective].sort((a, b) => b.from - a.from)) {
    after = after.slice(0, change.from) + change.insert + after.slice(change.to);
  }
  draft.setText(target, after);
  const annotations = draft.document.annotations;
  if (!Array.isArray(annotations)) return;
  const field = target.fieldPath.join('/');
  for (const annotation of annotations as any[]) {
    if (annotation?.target?.$ref?.nodeId !== target.owner.id || annotation.target.$ref.field !== field) continue;
    const mapped = mapAnchor({ range: annotation.range, touched: annotation.touched }, effective, before.length);
    annotation.range = mapped.range;
    annotation.touched = mapped.touched;
  }
}

/** Replaces the whole text, which detaches every annotation on the field (the contract's full replacement). */
function replaceWholeText(draft: Draft, target: FieldTarget, text: string): void {
  changeText(draft, target, [{ from: 0, to: draft.getText(target).length, insert: text }]);
}

/** Offsets of the start of line `from` and the end of line `to` (1-based, inclusive, excluding the final newline). */
function lineRange(op: Args, text: string, address: string): { from: number; to: number } | undefined {
  const lines = op.lines;
  if (lines === undefined) return undefined;
  const range = lines as { from?: unknown; to?: unknown } | null;
  const lineCount = text === '' ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  if (range === null || typeof range !== 'object' || Array.isArray(range)
    || !Number.isSafeInteger(range.from) || !Number.isSafeInteger(range.to)
    || (range.from as number) < 1 || (range.to as number) < (range.from as number)) {
    throw invalid('lines must be {from, to} with 1 <= from <= to.');
  }
  const from = range.from as number;
  if (from > lineCount) throw invalid(`lines.from exceeds the field's ${lineCount} lines.`, { address, lineCount });
  const to = Math.min(range.to as number, lineCount);
  let start = 0;
  for (let line = 1; line < from; line++) start = text.indexOf('\n', start) + 1;
  let end = start;
  for (let line = from; line <= to; line++) {
    const next = text.indexOf('\n', end);
    end = next === -1 ? text.length : next + (line < to ? 1 : 0);
  }
  return { from: start, to: end };
}

/** Where a line range limits matching, for messages. */
function withinLines(op: Args): string {
  const lines = op.lines as { from?: unknown; to?: unknown } | undefined;
  return lines ? ` within lines ${String(lines.from)}-${String(lines.to)}` : '';
}

/** Matches of `find` lying within `range`, which must number `expected`; otherwise no_match or ambiguous_match. */
function requireMatches(
  text: string, find: string, range: { from: number; to: number } | undefined, where: string, address: string,
  expected: number, hint: string,
): TextMatch[] {
  const matches = findAll(text, find).filter((match) => !range || (match.from >= range.from && match.to <= range.to));
  if (matches.length === 0) {
    throw new ProjectError('no_match', `No match for ${JSON.stringify(find)} in ${address}${where}.`,
      { address, hint: 'Read or search the field and quote its text exactly.' });
  }
  if (matches.length !== expected) {
    throw new ProjectError('ambiguous_match',
      `Expected ${String(expected)} match(es) of ${JSON.stringify(find)}${where}; found ${matches.length}.`, {
        address, found: matches.length,
        candidates: matches.slice(0, candidateLimit).map((match) => excerpt(text, match)),
        truncation: { truncated: matches.length > candidateLimit, returned: Math.min(matches.length, candidateLimit),
          total: matches.length },
        hint,
      });
  }
  return matches;
}

function replaceText(base: ProjectModel, schema: Schema, draft: Draft, op: Args, notes: string[], index: number): FieldTarget {
  allowOnly(op, ['field', 'find', 'replace', 'expectedCount', 'lines']);
  const target = field(base, schema, string(op, 'field'), ['textField']);
  const find = string(op, 'find');
  const replace = string(op, 'replace');
  if (isBlankQuery(find)) throw invalid('replaceText requires a nonempty find.');
  const expectedCount = op.expectedCount ?? 1;
  if (!Number.isSafeInteger(expectedCount) || (expectedCount as number) < 1) {
    throw invalid('expectedCount must be a positive integer.');
  }
  const text = draft.getText(target);
  const matches = requireMatches(text, find, lineRange(op, text, target.address), withinLines(op), target.address,
    expectedCount as number, 'Quote more surrounding text, limit the search with lines, or set expectedCount to replace every match.');
  const replacements = matches.map(({ from, to }) => preserveUnchanged(text.slice(from, to), find, replace));
  if (replacements.some(({ keptOriginal }) => keptOriginal)) {
    notes.push(`Operation ${index}: unchanged words kept the field's original form (such as quotes, spacing, or line breaks); only the changed words were inserted as typed.`);
  }
  if (replacements.some(({ removed, inserted }) => curly.test(removed) && straight.test(inserted) && !curly.test(inserted))) {
    notes.push(`Operation ${index}: the replacement uses straight quotes where the matched text uses curly ones; it was inserted as given.`);
  }
  if (replacements.some(({ removed, inserted }) => removed.includes('\n') && !inserted.includes('\n'))) {
    notes.push(`Operation ${index}: the match spanned a line break that the replacement does not keep.`);
  }
  // Only the changed middle of each match is replaced, so annotations over unchanged words stay untouched.
  changeText(draft, target, matches.map((match, i) => ({
    from: match.from + replacements[i]!.from, to: match.from + replacements[i]!.to, insert: replacements[i]!.inserted,
  })));
  return target;
}

/** Annotation fields that callers may set; the rest are maintained by annotate and remapping. */
const settableAnnotationFields = ['body', 'resolved'];

function setField(base: ProjectModel, schema: Schema, draft: Draft, op: Args): FieldTarget {
  allowOnly(op, ['field', 'value']);
  const target = field(base, schema, string(op, 'field'), ['textField', 'valueField']);
  if (!('value' in op)) throw invalid('setField requires value.');
  if (target.owner.type === 'annotation' && !settableAnnotationFields.includes(target.fieldPath.join('/'))) {
    throw invalid(`An annotation's ${target.fieldPath.join('/')} is maintained by the API.`,
      { address: target.address, settable: settableAnnotationFields });
  }
  if (target.kind === 'textField') {
    if (typeof op.value !== 'string') throw invalid('A text field\'s value must be a string.', { address: target.address });
    replaceWholeText(draft, target, op.value);
  } else {
    draft.setValue(target, op.value);
  }
  return target;
}

function retitle(base: ProjectModel, schema: Schema, draft: Draft, op: Args, notes: string[], index: number): FieldTarget {
  allowOnly(op, ['node', 'title']);
  const address = string(op, 'node');
  const node = resolveAddress(base, address, schema);
  if (node.kind !== 'node') {
    throw new ProjectError('wrong_kind', `retitle expects a node, not a ${node.kind}.`,
      { address, expected: ['node'], actual: node.kind });
  }
  if (typeFields(schema, node.type).title?.kind !== 'text') {
    throw new ProjectError('wrong_kind', `A ${node.type} has no title.`, { address, expected: ['titled node'], actual: node.type });
  }
  const title = string(op, 'title');
  const target = field(base, schema, address ? `${address}/title` : 'title', ['textField']);
  replaceWholeText(draft, target, title);
  notes.push(`Operation ${index}: the title changed; the node's address (slug) is unchanged.`);
  return target;
}

const inlineTextLimit = 200;

function lineOf(text: string, offset: number): number {
  return text.slice(0, offset).split('\n').length;
}

/**
 * Creates annotations/<slug> on a text field: the whole field, a quote (find),
 * a span (find to findEnd), or whole lines (lines). With find, lines limits
 * where the quotes may match. Quotes must match exactly once.
 */
function annotate(base: ProjectModel, schema: Schema, draft: Draft, op: Args, notes: string[], index: number): void {
  allowOnly(op, ['field', 'slug', 'body', 'find', 'findEnd', 'lines']);
  const target = field(base, schema, string(op, 'field'), ['textField']);
  if (target.owner.type === 'annotation') {
    throw new ProjectError('wrong_kind', 'Annotations cannot annotate annotations.',
      { address: target.address, expected: ['text field outside annotations'], actual: 'annotation field' });
  }
  const slug = string(op, 'slug');
  if (!isValidSlug(slug)) {
    throw new ProjectError('invalid_slug', `Invalid slug ${JSON.stringify(slug)}: use lowercase words joined by hyphens.`,
      { slug, pattern: '[a-z][a-z0-9]*(?:-[a-z0-9]+)*' });
  }
  const annotations = draft.document.annotations;
  if (!Array.isArray(annotations)) throw new ProjectError('unsupported', 'This project has no annotations collection.');
  if (annotations.some((annotation: any) => annotation?.$slug === slug)) {
    throw new ProjectError('collision', `annotations/${slug} already exists.`, { address: `annotations/${slug}` });
  }
  const body = string(op, 'body');
  if (!body.trim()) throw invalid('annotate requires a nonempty body.');
  const text = draft.getText(target);
  const lines = lineRange(op, text, target.address);
  let range: { from: number; to: number };
  if (op.find === undefined) {
    if (op.findEnd !== undefined) throw invalid('findEnd requires find.');
    range = lines ?? { from: 0, to: text.length };
  } else {
    const find = string(op, 'find');
    if (isBlankQuery(find)) throw invalid('find must not be empty.');
    const hint = 'Quote more surrounding text, or limit the search with lines.';
    const [start] = requireMatches(text, find, lines, withinLines(op), target.address, 1, hint);
    range = start!;
    if (op.findEnd !== undefined) {
      const findEnd = string(op, 'findEnd');
      if (isBlankQuery(findEnd)) throw invalid('findEnd must not be empty.');
      const after = { from: start!.to, to: lines?.to ?? text.length };
      const [end] = requireMatches(text, findEnd, after, ' after find', target.address, 1, `${hint} findEnd must match once after find.`);
      range = { from: start!.from, to: end!.to };
    }
  }
  if (range.from >= range.to) throw invalid('The annotated range is empty.', { address: target.address });
  const id = randomUUID();
  const store = (fieldPath: string[], value: string, filename: string): unknown => {
    if (!value.includes('\n') && value.length <= inlineTextLimit) return value;
    draft.files.set(textFilePath(id, fieldPath, filename), value);
    return { $file: filename };
  };
  annotations.push({
    $id: id, $slug: slug,
    target: { $ref: { nodeId: target.owner.id, field: target.fieldPath.join('/'), path: target.address } },
    body: store(['body'], body, 'body.md'),
    resolved: false,
    range,
    touched: false,
    source: { version: textVersion(text), text: store(['source', 'text'], text, 'text.txt'), from: range.from, to: range.to },
  });
  const [first, last] = [lineOf(text, range.from), lineOf(text, range.to - 1)];
  notes.push(`Operation ${index}: annotations/${slug} covers ${first === last ? `line ${first}` : `lines ${first}-${last}`} of ${target.address}.`);
}

export function applyBatch(base: ProjectModel, schema: Schema, operations: unknown): BatchResult {
  if (!Array.isArray(operations) || operations.length === 0) throw invalid('operations must be a nonempty array.');
  const draft = new Draft(base);
  const notes: string[] = [];
  const renames: Rename[] = [];
  for (const [index, raw] of operations.entries()) {
    try {
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw invalid('Each operation must be an object.');
      const op = raw as Args;
      const name = op.op;
      if (typeof name !== 'string' || (!supported.includes(name) && !planned.includes(name))) {
        throw invalid(`Unknown operation ${String(name)}.`, { operations: [...supported, ...planned] });
      }
      if (!supported.includes(name)) throw new ProjectError('unsupported', `${name} is not implemented yet.`);
      if (name === 'replaceText') replaceText(base, schema, draft, op, notes, index);
      else if (name === 'setField') setField(base, schema, draft, op);
      else if (name === 'annotate') annotate(base, schema, draft, op, notes, index);
      else if (name === 'setSlug' || name === 'freshenSlug') renames.push(rename(base, schema, draft, op, notes, index));
      else retitle(base, schema, draft, op, notes, index);
    } catch (error) {
      if (error instanceof ProjectError) {
        throw new ProjectError(error.code, `Operation ${index}: ${error.message}`, { ...error.details, operation: index });
      }
      throw error;
    }
  }
  const model: ProjectModel = { document: draft.document, files: draft.files };
  refreshAnnotationPaths(model, schema);
  assertNoCollisions(model, schema, renames);
  assertValidProject(model, schema);
  return { model, notes };
}

interface Rename {
  readonly collection: string;
  readonly slug: string;
  readonly index: number;
  /** True when freshenSlug derived the slug. */
  readonly derived: boolean;
}

/**
 * setSlug and freshenSlug change a collection member's own slug; its
 * descendants' addresses follow, and no files move because text is stored by
 * identity. Collisions are checked on the batch's final state, so two
 * operations can swap sibling slugs.
 */
function rename(base: ProjectModel, schema: Schema, draft: Draft, op: Args, notes: string[], index: number): Rename {
  allowOnly(op, op.op === 'setSlug' ? ['node', 'slug'] : ['node']);
  const address = string(op, 'node');
  const node = resolveAddress(base, address, schema);
  if (node.kind !== 'node' || node.position === undefined) {
    throw new ProjectError('wrong_kind', `${String(op.op)} expects a collection member, which has a slug.`,
      { address, expected: ['collection member'], actual: node.kind === 'node' ? 'node outside a collection' : node.kind });
  }
  const collection = address.slice(0, address.lastIndexOf('/'));
  let slug: string;
  if (op.op === 'setSlug') {
    slug = string(op, 'slug');
    if (!isValidSlug(slug)) {
      throw new ProjectError('invalid_slug', `Invalid slug ${JSON.stringify(slug)}: use lowercase words joined by hyphens, at most 64 characters.`,
        { slug, pattern: '[a-z][a-z0-9]*(?:-[a-z0-9]+)*' });
    }
  } else {
    slug = deriveSlug(...slugSource(base, schema, draft, node));
  }
  const target = draft.node(node.id);
  if (target.$slug === slug) {
    notes.push(`Operation ${index}: ${address} already has the slug ${slug}.`);
  } else {
    target.$slug = slug;
    notes.push(`Operation ${index}: ${address} is now ${collection}/${slug}; its descendants' addresses follow, and no files move.`);
  }
  return { collection, slug, index, derived: op.op === 'freshenSlug' };
}

/** freshenSlug's source: the current title or name, or else the first eight words of the first text field. */
function slugSource(base: ProjectModel, schema: Schema, draft: Draft, node: Extract<Resolved, { kind: 'node' }>): [string, number?] {
  const fields = typeFields(schema, node.type);
  for (const name of ['title', 'name']) {
    if (fields[name]?.kind === 'text' && node.value[name] !== undefined) {
      return [draft.getText(field(base, schema, `${node.address}/${name}`, ['textField']))];
    }
  }
  const text = Object.entries(fields).find(([name, spec]) => spec.kind === 'text' && node.value[name] !== undefined);
  if (!text) throw new ProjectError('invalid_slug', `A ${node.type} has no text to derive a slug from; use setSlug.`);
  return [draft.getText(field(base, schema, `${node.address}/${text[0]}`, ['textField'])), 8];
}

/** Reports a duplicate sibling slug in the final state as a collision, naming the rename that caused it. */
function assertNoCollisions(model: ProjectModel, schema: Schema, renames: readonly Rename[]): void {
  for (const problem of validateProject(model, schema)) {
    if (problem.rule !== 'duplicate-slug') continue;
    const cause = [...renames].reverse().find((item) => `${item.collection}/${item.slug}` === problem.address);
    throw new ProjectError('collision', `${problem.address} would name two siblings.`, {
      address: problem.address, ...(cause ? { operation: cause.index } : {}), ...(cause?.derived ? { derived: cause.slug } : {}),
      hint: 'Choose another slug with setSlug, or rename the other sibling in the same edit.',
    });
  }
}

/** Points every annotation's target path at its target field's current address, after renames. */
function refreshAnnotationPaths(model: ProjectModel, schema: Schema): void {
  const annotations = model.document.annotations;
  if (!Array.isArray(annotations) || !annotations.length) return;
  const addresses = new Map<string, string>();
  for (const item of walkProject(model, resolveAddress(model, '', schema), schema)) {
    if (item.kind === 'node') addresses.set(item.id, item.address);
  }
  for (const annotation of annotations as any[]) {
    const reference = annotation?.target?.$ref;
    const owner = reference ? addresses.get(reference.nodeId) : undefined;
    if (owner !== undefined) reference.path = owner ? `${owner}/${reference.field}` : reference.field;
  }
}
