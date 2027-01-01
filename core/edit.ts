import { mapAnchor } from './annotations.ts';
import type { TextChange } from './annotations.ts';
import {
  assertValidProject, deriveSlug, isValidSlug, ProjectError, resolveAddress, textsWithin, textValue, textVersion, typeFields,
  validateProject, walkProject,
} from './project.ts';
import type { ProjectModel, Resolved, Schema, TypeFields } from './project.ts';
import { excerpt, findAll, isBlankQuery, preserveUnchanged } from './textmatch.ts';
import type { TextMatch } from './textmatch.ts';

/**
 * Applies an edit batch to a copy of a project. Every address resolves against
 * the batch's base revision; operations apply in order to the copy; the final
 * state is validated once. The base model is never modified.
 *
 * Callers that know a node's $id, such as the service, can write #<$id> in place
 * of the node's address, alone or followed by a field: #<$id>/scenes.
 */

export interface BatchResult {
  readonly model: ProjectModel;
  readonly notes: readonly string[];
}

type Args = Record<string, unknown>;
type FieldTarget = Extract<Resolved, { kind: 'textField' | 'valueField' }>;
/** Enough to find a field in the draft: its owner's identity and the field path. */
type FieldLocation = { readonly owner: { readonly id: string }; readonly fieldPath: readonly string[] };

const supported = ['replaceText', 'setField', 'retitle', 'annotate', 'setSlug', 'freshenSlug', 'insert', 'move', 'remove'];
const planned: string[] = [];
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

/** The array holding the node with this identity, and its index there. */
function findInCollection(value: unknown, id: string): { array: unknown[]; index: number } | undefined {
  if (Array.isArray(value)) {
    const index = value.findIndex((item) => (item as Record<string, unknown> | null)?.$id === id);
    if (index !== -1) return { array: value, index };
    for (const item of value) {
      const found = findInCollection(item, id);
      if (found) return found;
    }
  } else if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) {
      const found = findInCollection(child, id);
      if (found) return found;
    }
  }
  return undefined;
}

class Draft {
  readonly document: Record<string, unknown>;
  readonly texts: Map<string, string>;
  readonly #nodes: Map<string, Record<string, unknown>>;
  /** Identities removed earlier in the batch, with their whole subtrees. */
  readonly #removed = new Set<string>();

  constructor(base: ProjectModel) {
    this.document = structuredClone(base.document);
    this.texts = new Map(base.texts);
    this.#nodes = indexNodes(this.document);
  }

  #live(id: string): Record<string, unknown> {
    if (this.#removed.has(id)) {
      throw new ProjectError('not_found', 'That node was removed earlier in this batch.', { $id: id });
    }
    return this.#nodes.get(id)!;
  }

  /** The draft's node object with this identity; not_found if an earlier operation removed it. */
  node(id: string): Record<string, unknown> {
    return this.#live(id);
  }

  has(id: string): boolean {
    return this.#nodes.has(id);
  }

  /** Indexes a node and its descendants after they are added to the document. */
  register(node: Record<string, unknown>): void {
    indexNodes(node, this.#nodes);
  }

  /** Removes a collection member from its current collection, wherever it is now. */
  detach(id: string): void {
    const found = findInCollection(this.document, id);
    if (!found) throw new Error(`Node ${id} is not in a collection.`);
    found.array.splice(found.index, 1);
  }

  /** Removes a collection member and its subtree, with their texts; returns the removed identities. */
  remove(id: string): Set<string> {
    const node = this.#live(id);
    const subtree = new Set(indexNodes(node).keys());
    this.detach(id);
    for (const removed of subtree) this.#removed.add(removed);
    for (const text of textsWithin(node)) this.texts.delete(text);
    return subtree;
  }

  /** The object holding a field, and the field's key, located by owner identity. */
  #slot(target: FieldLocation): { container: Record<string, unknown>; key: string } {
    let container = this.#live(target.owner.id);
    const path = [...target.fieldPath];
    const key = path.pop()!;
    for (const step of path) container = container[step] as Record<string, unknown>;
    return { container, key };
  }

  getText(target: FieldLocation): string {
    const { container, key } = this.#slot(target);
    return textValue(this, container[key], key).text;
  }

  setText(target: FieldTarget, text: string): void {
    const { container, key } = this.#slot(target);
    this.texts.set(textValue(this, container[key], key).textId, text);
  }

  /** The value of a text field that does not exist yet. */
  addText(text: string): { readonly $text: string } {
    const id = crypto.randomUUID();
    this.texts.set(id, text);
    return { $text: id };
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
  const id = crypto.randomUUID();
  annotations.push({
    $id: id, $slug: slug,
    target: { $ref: { nodeId: target.owner.id, field: target.fieldPath.join('/'), path: target.address } },
    body: draft.addText(body),
    resolved: false,
    range,
    touched: false,
    source: { version: textVersion(text), text: draft.addText(text), from: range.from, to: range.to },
  });
  const [first, last] = [lineOf(text, range.from), lineOf(text, range.to - 1)];
  notes.push(`Operation ${index}: annotations/${slug} covers ${first === last ? `line ${first}` : `lines ${first}-${last}`} of ${target.address}.`);
}

export function applyBatch(base: ProjectModel, schema: Schema, operations: unknown): BatchResult {
  if (!Array.isArray(operations) || operations.length === 0) throw invalid('operations must be a nonempty array.');
  const draft = new Draft(base);
  const notes: string[] = [];
  const placements: Placement[] = [];
  const labels: Labels = new Map();
  let baseAddresses: Map<string, string> | undefined;
  for (const [index, raw] of operations.entries()) {
    try {
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw invalid('Each operation must be an object.');
      const op = withAddresses(raw as Args, () => baseAddresses ??= nodeAddresses(base, schema));
      const name = op.op;
      if (typeof name !== 'string' || (!supported.includes(name) && !planned.includes(name))) {
        throw invalid(`Unknown operation ${String(name)}.`, { operations: [...supported, ...planned] });
      }
      if (!supported.includes(name)) throw new ProjectError('unsupported', `${name} is not implemented yet.`);
      const context: Context = { base, schema, draft, labels, notes, index };
      if (name === 'replaceText') replaceText(base, schema, draft, op, notes, index);
      else if (name === 'setField') setField(base, schema, draft, op);
      else if (name === 'annotate') annotate(base, schema, draft, op, notes, index);
      else if (name === 'setSlug' || name === 'freshenSlug') placements.push(rename(context, op));
      else if (name === 'insert') placements.push(insert(context, op));
      else if (name === 'move') placements.push(...move(context, op));
      else if (name === 'remove') remove(context, op);
      else retitle(base, schema, draft, op, notes, index);
    } catch (error) {
      if (error instanceof ProjectError) {
        throw new ProjectError(error.code, `Operation ${index}: ${error.message}`, { ...error.details, operation: index });
      }
      throw error;
    }
  }
  const { model, addresses } = finish(draft, schema, placements);
  for (const [label, { id }] of labels) notes.push(`${label} is ${addresses.get(id)} ($id ${id}).`);
  return { model, notes };
}

/** The draft as a valid project, with its nodes' addresses. */
function finish(draft: Draft, schema: Schema, placements: readonly Placement[]): { model: ProjectModel; addresses: Map<string, string> } {
  const model: ProjectModel = { document: draft.document, texts: draft.texts };
  const addresses = nodeAddresses(model, schema);
  refreshAnnotationPaths(model, addresses);
  assertNoCollisions(model, schema, placements, addresses);
  assertValidProject(model, schema);
  return { model, addresses };
}

export interface Restoration {
  /** The node as it was in the tree, with everything inside it. Its slug may be changed. */
  readonly node: Readonly<Record<string, unknown>>;
  /** The words of its texts, by ID. Any others are ignored. */
  readonly texts: ReadonlyMap<string, string>;
  /** Where to put it, as in an insert operation: last, unless `after` or `atStart` says otherwise. */
  readonly collection: string;
  readonly after?: string;
  readonly atStart?: true;
}

/**
 * Puts a removed node back with its original identities and texts, and returns
 * the new model. It is not an edit operation, because only the service has what
 * was removed, and agents must not choose identities. Annotations that were
 * detached when the node was removed stay detached.
 */
export function restoreNode(base: ProjectModel, schema: Schema, { node, texts, ...place }: Restoration): ProjectModel {
  const draft = new Draft(base);
  const context: Context = { base, schema, draft, labels: new Map(), notes: [], index: 0 };
  const op = withAddresses(place, () => nodeAddresses(base, schema));
  const { array } = destination(context, string(op, 'collection'));
  const present = [...indexNodes(node).keys()].find((id) => draft.has(id));
  if (present !== undefined) throw invalid('The project already has a node with this $id.', { $id: present });
  for (const id of textsWithin(node)) {
    if (draft.texts.has(id)) throw invalid('The project already has a text with this ID.', { text: id });
    const text = texts.get(id);
    if (text === undefined) throw invalid('The words of a text are missing.', { text: id });
    draft.texts.set(id, text);
  }
  array.splice(insertionIndex(context, op, array), 0, { ...node });
  return finish(draft, schema, []).model;
}

const addressArguments = ['field', 'node', 'through', 'collection', 'toCollection', 'after'];

/** The same arguments with each #<$id> replaced by that node's address in the base revision. */
function withAddresses(args: Args, addresses: () => ReadonlyMap<string, string>): Args {
  const converted = { ...args };
  for (const name of addressArguments) {
    const value = args[name];
    if (typeof value !== 'string' || !value.startsWith('#')) continue;
    const [id, ...rest] = value.slice(1).split('/');
    const address = addresses().get(id!);
    if (address === undefined) throw new ProjectError('not_found', `No node has the $id ${id}.`, { $id: id });
    converted[name] = [...(address ? [address] : []), ...rest].join('/');
  }
  return converted;
}

/** Labels name nodes inserted earlier in the batch: '@dinner' -> its identity and type. */
type Labels = Map<string, { readonly id: string; readonly type: string }>;
const labelPattern = /^@[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

interface Context {
  readonly base: ProjectModel;
  readonly schema: Schema;
  readonly draft: Draft;
  readonly labels: Labels;
  readonly notes: string[];
  readonly index: number;
}

/** A node given its slug or position by an operation, for attributing final-state collisions. */
interface Placement {
  readonly id: string;
  readonly index: number;
  /** The slug freshenSlug derived, if it did. */
  readonly derived?: string;
}

/** Every node's current address in a model, by identity. */
function nodeAddresses(model: ProjectModel, schema: Schema): Map<string, string> {
  const addresses = new Map<string, string>();
  for (const item of walkProject(model, resolveAddress(model, '', schema), schema)) {
    if (item.kind === 'node') addresses.set(item.id, item.address);
  }
  return addresses;
}

/**
 * Resolves a base address against the batch's base revision, or a label
 * address (@label or @label/...) against the draft as it is now.
 */
function resolveTarget(context: Context, address: string): Resolved {
  if (!address.startsWith('@')) return resolveAddress(context.base, address, context.schema);
  const [label, ...rest] = address.split('/');
  const entry = context.labels.get(label!);
  if (!entry) {
    throw new ProjectError('not_found', `No label ${label} was defined earlier in this batch.`,
      { address, labels: [...context.labels.keys()] });
  }
  context.draft.node(entry.id);
  const model = { document: context.draft.document, texts: context.draft.texts };
  const current = nodeAddresses(model, context.schema).get(entry.id)!;
  return resolveAddress(model, [current, ...rest].filter(Boolean).join('/'), context.schema);
}

/** A collection member, by base address or label; not_found if an earlier operation removed it. */
function member(context: Context, address: string, operation: string): Extract<Resolved, { kind: 'node' }> {
  const node = resolveTarget(context, address);
  if (node.kind !== 'node' || node.position === undefined) {
    throw new ProjectError('wrong_kind', `${operation} expects a collection member.`,
      { address, expected: ['collection member'], actual: node.kind === 'node' ? 'node outside a collection' : node.kind });
  }
  context.draft.node(node.id);
  return node;
}

/**
 * remove deletes a collection member with its subtree and their texts.
 * Removing annotations/<slug> deletes that annotation. Other annotations on
 * removed text are detached, not deleted (range null, touched), keeping their
 * last known path as evidence, as the annotation contract requires.
 */
function remove(context: Context, op: Args): void {
  allowOnly(op, ['node']);
  const address = string(op, 'node');
  const node = member(context, address, 'remove');
  const removed = context.draft.remove(node.id);
  let detached = 0;
  const annotations = context.draft.document.annotations;
  for (const annotation of Array.isArray(annotations) ? annotations as any[] : []) {
    if (removed.has(annotation?.target?.$ref?.nodeId) && annotation.range !== null) {
      annotation.range = null;
      annotation.touched = true;
      detached++;
    }
  }
  const descendants = removed.size - 1;
  context.notes.push(`Operation ${context.index}: removed ${address}`
    + `${descendants ? ` and ${descendants} node(s) inside it` : ''}${detached ? `; ${detached} annotation(s) on its text are now detached` : ''}.`);
}

/**
 * setSlug and freshenSlug change a collection member's own slug; its
 * descendants' addresses follow. Collisions are checked on the batch's final state, so two
 * operations can swap sibling slugs.
 */
function rename(context: Context, op: Args): Placement {
  const { draft, notes, index } = context;
  allowOnly(op, op.op === 'setSlug' ? ['node', 'slug'] : ['node']);
  const address = string(op, 'node');
  const node = member(context, address, String(op.op));
  const collection = address.slice(0, address.lastIndexOf('/'));
  let slug: string;
  if (op.op === 'setSlug') {
    slug = string(op, 'slug');
    if (!isValidSlug(slug)) {
      throw new ProjectError('invalid_slug', `Invalid slug ${JSON.stringify(slug)}: use lowercase words joined by hyphens, at most 64 characters.`,
        { slug, pattern: '[a-z][a-z0-9]*(?:-[a-z0-9]+)*' });
    }
  } else {
    slug = deriveSlug(...slugSource(context, node));
  }
  const target = draft.node(node.id);
  if (target.$slug === slug) {
    notes.push(`Operation ${index}: ${address} already has the slug ${slug}.`);
  } else {
    target.$slug = slug;
    notes.push(`Operation ${index}: ${address} is now ${collection}/${slug}; its descendants' addresses follow.`);
  }
  return { id: node.id, index, ...(op.op === 'freshenSlug' ? { derived: slug } : {}) };
}

/** freshenSlug's source: the current title or name, or else the first eight words of the first text field. */
function slugSource(context: Context, node: Extract<Resolved, { kind: 'node' }>): [string, number?] {
  const fields = typeFields(context.schema, node.type);
  const current = context.draft.node(node.id);
  const read = (name: string) => context.draft.getText({ owner: { id: node.id }, fieldPath: [name] });
  for (const name of ['title', 'name']) {
    if (fields[name]?.kind === 'text' && current[name] !== undefined) return [read(name)];
  }
  const text = Object.entries(fields).find(([name, spec]) => spec.kind === 'text' && current[name] !== undefined);
  if (!text) throw new ProjectError('invalid_slug', `A ${node.type} has no text to derive a slug from; use setSlug.`);
  return [read(text[0]), 8];
}

/** Reports a duplicate sibling slug in the final state as a collision, naming the operation that caused it. */
function assertNoCollisions(
  model: ProjectModel, schema: Schema, placements: readonly Placement[], addresses: ReadonlyMap<string, string>,
): void {
  for (const problem of validateProject(model, schema)) {
    if (problem.rule !== 'duplicate-slug') continue;
    const cause = [...placements].reverse().find((item) => addresses.get(item.id) === problem.address);
    throw new ProjectError('collision', `${problem.address} would name two siblings.`, {
      address: problem.address, ...(cause ? { operation: cause.index } : {}), ...(cause?.derived ? { derived: cause.derived } : {}),
      hint: 'Choose another slug with setSlug, or rename the other sibling in the same edit.',
    });
  }
}

/** Points every annotation's target path at its target field's current address, after renames and moves. */
function refreshAnnotationPaths(model: ProjectModel, addresses: ReadonlyMap<string, string>): void {
  const annotations = model.document.annotations;
  if (!Array.isArray(annotations) || !annotations.length) return;
  for (const annotation of annotations as any[]) {
    const reference = annotation?.target?.$ref;
    const owner = reference ? addresses.get(reference.nodeId) : undefined;
    if (owner !== undefined) reference.path = owner ? `${owner}/${reference.field}` : reference.field;
  }
}

/** A destination collection in the draft, by base address or label address. */
function destination(context: Context, address: string): {
  readonly array: Record<string, unknown>[]; readonly type: string; readonly ownerId: string;
} {
  const target = resolveTarget(context, address);
  if (target.kind !== 'collection') {
    throw new ProjectError('wrong_kind', `Expected a collection address, not a ${target.kind}.`,
      { address, expected: ['collection'], actual: target.kind });
  }
  if (target.type === 'annotation') {
    throw invalid('Annotations are created with annotate, not inserted or moved.', { address });
  }
  const field = address.split('/').at(-1)!;
  return { array: context.draft.node(target.owner.id)[field] as Record<string, unknown>[], type: target.type, ownerId: target.owner.id };
}

/** Where to place nodes in the destination: after a sibling, first (atStart), or by default last. */
function insertionIndex(context: Context, op: Args, array: readonly Record<string, unknown>[]): number {
  if (op.after !== undefined && op.atStart !== undefined) throw invalid('Use after or atStart, not both.');
  if (op.atStart !== undefined) {
    if (op.atStart !== true) throw invalid('atStart must be true when given.');
    return 0;
  }
  if (op.after === undefined) return array.length;
  const after = string(op, 'after');
  const sibling = member(context, after, 'after');
  const at = array.findIndex((item) => item.$id === sibling.id);
  if (at === -1) throw invalid('after must name a node in the destination collection.', { after });
  return at + 1;
}

/** Gives a new node and every node inside it a fresh identity, and each of its texts an ID. */
function materialize(context: Context, value: Record<string, unknown>, type: string): Record<string, unknown> {
  if ('$id' in value) throw invalid('New nodes get their $id from the API; leave it out of value.');
  const node: Record<string, unknown> = { $id: crypto.randomUUID(), ...structuredClone(value) };
  const fill = (container: Record<string, unknown>, fields: TypeFields, path: string[]) => {
    for (const [name, spec] of Object.entries(fields)) {
      const item = container[name];
      if (item === undefined) continue;
      if (spec.kind === 'text') {
        if (typeof item !== 'string') throw invalid(`Text fields of a new node must be strings: ${[...path, name].join('/')}.`);
        container[name] = context.draft.addText(item);
      } else if (spec.kind === 'node' && isObject(item)) {
        container[name] = materialize(context, item, spec.type);
      } else if (spec.kind === 'collection' && Array.isArray(item)) {
        container[name] = item.map((child) => (isObject(child) ? materialize(context, child, spec.type) : child));
      } else if (spec.kind === 'record' && isObject(item)) {
        fill(item, spec.fields, [...path, name]);
      }
    }
  };
  fill(node, typeFields(context.schema, type), []);
  return node;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * insert adds a new node to a collection, with fresh identities throughout.
 * A label names it for later operations in the batch, which address it as
 * @label or @label/<field>/...
 */
function insert(context: Context, op: Args): Placement {
  allowOnly(op, ['collection', 'value', 'label', 'after', 'atStart']);
  const label = op.label === undefined ? undefined : string(op, 'label');
  if (label !== undefined && !labelPattern.test(label)) {
    throw invalid('A label is written with a leading @ and lowercase words, for example @dinner.', { label });
  }
  if (label !== undefined && context.labels.has(label)) throw invalid(`The label ${label} is already used in this batch.`, { label });
  const address = string(op, 'collection');
  const target = destination(context, address);
  if (!isObject(op.value)) throw invalid('value must be an object: the new node, with its $slug and fields.');
  if (!isValidSlug(op.value.$slug)) {
    throw new ProjectError('invalid_slug', `The new node needs a valid $slug, not ${JSON.stringify(op.value.$slug)}.`,
      { slug: op.value.$slug, pattern: '[a-z][a-z0-9]*(?:-[a-z0-9]+)*' });
  }
  const node = materialize(context, op.value, target.type);
  target.array.splice(insertionIndex(context, op, target.array), 0, node);
  context.draft.register(node);
  if (label !== undefined) context.labels.set(label, { id: node.$id as string, type: target.type });
  context.notes.push(`Operation ${context.index}: inserted a ${target.type} into ${address}${label ? ` as ${label}` : ''}.`);
  return { id: node.$id as string, index: context.index };
}

/**
 * move places a collection member, or with through the run of its siblings
 * from node to through in base order, into a collection. Identities, texts, and
 * annotations stay with the nodes.
 */
function move(context: Context, op: Args): Placement[] {
  allowOnly(op, ['node', 'through', 'toCollection', 'after', 'atStart']);
  const address = string(op, 'node');
  const first = member(context, address, 'move');
  let ids = [first.id];
  if (op.through !== undefined) {
    const through = string(op, 'through');
    const parent = address.slice(0, address.lastIndexOf('/'));
    if (address.startsWith('@') || through.startsWith('@') || through.slice(0, through.lastIndexOf('/')) !== parent) {
      throw invalid('node and through must be base addresses of siblings in the same collection.', { node: address, through });
    }
    const last = member(context, through, 'through');
    const items = (resolveAddress(context.base, parent, context.schema) as Extract<Resolved, { kind: 'collection' }>).items;
    const [from, to] = [items.findIndex((item) => item.$id === first.id), items.findIndex((item) => item.$id === last.id)];
    if (to < from) throw invalid('through must come after node in the collection.', { node: address, through });
    ids = items.slice(from, to + 1).map((item) => String(item.$id));
  }
  const target = destination(context, string(op, 'toCollection'));
  if (target.type !== first.type) {
    throw new ProjectError('wrong_kind', `A ${first.type} cannot move into a collection of ${target.type} nodes.`,
      { node: address, expected: [`${first.type} collection`], actual: `${target.type} collection` });
  }
  const moving = ids.map((id) => context.draft.node(id));
  const inside = new Set(moving.flatMap((node) => [...indexNodes(node).keys()]));
  if (inside.has(target.ownerId)) throw invalid('A node cannot move into itself or its own descendants.', { node: address });
  if (op.after !== undefined && inside.has(member(context, string(op, 'after'), 'after').id)) {
    throw invalid('after must not be one of the nodes being moved.', { after: op.after });
  }
  for (const id of ids) context.draft.detach(id);
  target.array.splice(insertionIndex(context, op, target.array), 0, ...moving);
  context.notes.push(`Operation ${context.index}: moved ${ids.length === 1 ? address : `${ids.length} nodes from ${address}`} to ${String(op.toCollection)}.`);
  return ids.map((id) => ({ id, index: context.index }));
}
