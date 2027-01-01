import { mapAnchor } from './annotations.ts';
import type { TextChange } from './annotations.ts';
import { annotationType, guideFor, isRecord } from './guides.ts';
import type { FieldSpec, NodeType } from './guides.ts';
import {
  assertValidProject, deriveSlug, fieldsOf, isValidSlug, isValidType, ProjectError, resolveAddress, textsWithin, textValue,
  textVersion, typeOf, validateProject, walkProject,
} from './project.ts';
import type { ProjectModel, Resolved } from './project.ts';
import { excerpt, findAll, isBlankQuery, preserveUnchanged } from './textmatch.ts';
import type { TextMatch } from './textmatch.ts';

/**
 * Applies an edit batch to a copy of a project. Every address resolves against
 * the batch's base revision; operations apply in order to the copy; the final
 * state is validated once. The base model is never modified.
 *
 * Any node can have any field. So that a typing mistake does not make a new one,
 * only addField adds a field to a node that exists; the rest refuse an unknown one.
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

const supported = ['replaceText', 'setField', 'retitle', 'annotate', 'setSlug', 'freshenSlug', 'insert', 'move', 'remove',
  'addField', 'removeField', 'renameField', 'setType'];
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
  /** What fields of the base project are called now, by `node/field`; null if removed. */
  readonly #renamed = new Map<string, string | null>();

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

  /** What a field of the base project is called now. */
  fieldName(owner: string, field: string): string {
    const name = this.#renamed.get(`${owner}/${field}`);
    if (name === null) throw new ProjectError('not_found', `${field} was removed earlier in this batch.`, { $id: owner });
    return name ?? field;
  }

  /** Gives a field another name, or with null removes it and its text. */
  renameField(owner: string, field: string, name: string | null): void {
    const node = this.#live(owner);
    if (name !== null) node[name] = node[field];
    else for (const text of textsWithin(node[field])) this.texts.delete(text);
    delete node[field];
    const [original] = [...this.#renamed].find(([key, now]) => now === field && key.startsWith(`${owner}/`)) ?? [`${owner}/${field}`];
    this.#renamed.set(original, name);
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

function field(context: Context, address: string, accepted: readonly ('textField' | 'valueField')[]): FieldTarget {
  const target = resolveTarget(context, address);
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

function replaceText(context: Context, op: Args): void {
  const { draft, notes, index } = context;
  allowOnly(op, ['field', 'find', 'replace', 'expectedCount', 'lines']);
  const target = field(context, string(op, 'field'), ['textField']);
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
}

/** Annotation fields that callers may set; the rest are maintained by annotate and remapping. */
const settableAnnotationFields = ['body', 'resolved'];

function setField(context: Context, op: Args): void {
  const { draft } = context;
  allowOnly(op, ['field', 'value']);
  const target = field(context, string(op, 'field'), ['textField', 'valueField']);
  if (!('value' in op)) throw invalid('setField requires value.');
  if (target.owner.type === annotationType && !settableAnnotationFields.includes(target.fieldPath.join('/'))) {
    throw invalid(`An annotation's ${target.fieldPath.join('/')} is maintained by the API.`,
      { address: target.address, settable: settableAnnotationFields });
  }
  if (target.kind === 'textField') {
    if (typeof op.value !== 'string') throw invalid('A text field\'s value must be a string.', { address: target.address });
    replaceWholeText(draft, target, op.value);
  } else {
    if (target.owner.type !== annotationType && !isPlainValue(op.value)) {
      throw invalid('This field holds a number, or true or false. To hold words instead, remove it and add it again.', { address: target.address });
    }
    draft.setValue(target, op.value);
  }
}

function isPlainValue(value: unknown): value is number | boolean {
  return typeof value === 'boolean' || Number.isFinite(value);
}

function retitle(context: Context, op: Args): void {
  const { draft, notes, index } = context;
  allowOnly(op, ['node', 'title']);
  const address = string(op, 'node');
  const node = resolveTarget(context, address);
  if (node.kind !== 'node') {
    throw new ProjectError('wrong_kind', `retitle expects a node, not a ${node.kind}.`,
      { address, expected: ['node'], actual: node.kind });
  }
  if (!isText(draft.node(node.id).title)) {
    throw new ProjectError('wrong_kind', `This ${node.type ?? 'node'} has no title.`,
      { address, expected: ['titled node'], actual: node.type ?? 'node', hint: 'Add one with addField.' });
  }
  const title = string(op, 'title');
  const owner = { id: node.id, type: node.type, address: node.address };
  replaceWholeText(draft, { kind: 'textField', address, owner, fieldPath: ['title'], textId: '', text: '' }, title);
  notes.push(`Operation ${index}: the title changed; the node's address (slug) is unchanged.`);
}

function isText(value: unknown): boolean {
  return isRecord(value) && '$text' in value;
}

function lineOf(text: string, offset: number): number {
  return text.slice(0, offset).split('\n').length;
}

/**
 * Creates annotations/<slug> on a text field: the whole field, a quote (find),
 * a span (find to findEnd), or whole lines (lines). With find, lines limits
 * where the quotes may match. Quotes must match exactly once.
 */
function annotate(context: Context, op: Args): void {
  const { draft, notes, index } = context;
  allowOnly(op, ['field', 'slug', 'body', 'find', 'findEnd', 'lines']);
  const target = field(context, string(op, 'field'), ['textField']);
  if (target.owner.type === annotationType) {
    throw new ProjectError('wrong_kind', 'Annotations cannot annotate annotations.',
      { address: target.address, expected: ['text field outside annotations'], actual: 'annotation field' });
  }
  const slug = string(op, 'slug');
  if (!isValidSlug(slug)) {
    throw new ProjectError('invalid_slug', `Invalid slug ${JSON.stringify(slug)}: use lowercase words joined by hyphens.`,
      { slug, pattern: '[a-z][a-z0-9]*(?:-[a-z0-9]+)*' });
  }
  const annotations = (draft.document.annotations ??= []) as Record<string, unknown>[];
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

export function applyBatch(base: ProjectModel, operations: unknown): BatchResult {
  if (!Array.isArray(operations) || operations.length === 0) throw invalid('operations must be a nonempty array.');
  const draft = new Draft(base);
  const notes: string[] = [];
  const placements: Placement[] = [];
  const labels: Labels = new Map();
  const added: AddedFields = new Map();
  let baseAddresses: Map<string, string> | undefined;
  for (const [index, raw] of operations.entries()) {
    try {
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw invalid('Each operation must be an object.');
      const op = withAddresses(raw as Args, () => baseAddresses ??= nodeAddresses(base));
      const name = op.op;
      if (typeof name !== 'string' || (!supported.includes(name) && !planned.includes(name))) {
        throw invalid(`Unknown operation ${String(name)}.`, { operations: [...supported, ...planned] });
      }
      if (!supported.includes(name)) throw new ProjectError('unsupported', `${name} is not implemented yet.`);
      const context: Context = { base, draft, labels, added, notes, index };
      if (name === 'replaceText') replaceText(context, op);
      else if (name === 'setField') setField(context, op);
      else if (name === 'annotate') annotate(context, op);
      else if (name === 'setSlug' || name === 'freshenSlug') placements.push(rename(context, op));
      else if (name === 'insert') placements.push(insert(context, op));
      else if (name === 'move') placements.push(...move(context, op));
      else if (name === 'remove') remove(context, op);
      else if (name === 'addField') addField(context, op);
      else if (name === 'removeField' || name === 'renameField') changeField(context, op);
      else if (name === 'setType') setType(context, op);
      else retitle(context, op);
    } catch (error) {
      if (error instanceof ProjectError) {
        throw new ProjectError(error.code, `Operation ${index}: ${error.message}`, { ...error.details, operation: index });
      }
      throw error;
    }
  }
  const { model, addresses } = finish(draft, placements);
  for (const [label, id] of labels) notes.push(`${label} is ${addresses.get(id)} ($id ${id}).`);
  return { model, notes };
}

/** The draft as a valid project, with its nodes' addresses. */
function finish(draft: Draft, placements: readonly Placement[]): { model: ProjectModel; addresses: Map<string, string> } {
  const model: ProjectModel = { document: draft.document, texts: draft.texts };
  const addresses = nodeAddresses(model);
  refreshAnnotationPaths(model, addresses);
  assertNoCollisions(model, placements, addresses);
  assertValidProject(model);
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
export function restoreNode(base: ProjectModel, { node, texts, ...place }: Restoration): ProjectModel {
  const draft = new Draft(base);
  const context: Context = { base, draft, labels: new Map(), added: new Map(), notes: [], index: 0 };
  const op = withAddresses(place, () => nodeAddresses(base));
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
  return finish(draft, []).model;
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

/** Labels name nodes inserted earlier in the batch: '@dinner' -> its identity. */
type Labels = Map<string, string>;
/** Fields added earlier in the batch, by the address that they were given. */
type AddedFields = Map<string, { readonly owner: string; readonly field: string }>;
const labelPattern = /^@[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

interface Context {
  readonly base: ProjectModel;
  readonly draft: Draft;
  readonly labels: Labels;
  readonly added: AddedFields;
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
function nodeAddresses(model: ProjectModel): Map<string, string> {
  const addresses = new Map<string, string>();
  for (const item of walkProject(model, resolveAddress(model, ''))) {
    if (item.kind === 'node') addresses.set(item.id, item.address);
  }
  return addresses;
}

/**
 * Resolves a base address against the batch's base revision. A label address
 * (@label or @label/...), and the address of a field that was added earlier in the
 * batch, are resolved against the draft as it is now.
 */
function resolveTarget(context: Context, address: string): Resolved {
  const { base, draft, labels, added } = context;
  const inDraft = (owner: string, rest: readonly string[]) => {
    draft.node(owner);
    const model = { document: draft.document, texts: draft.texts };
    return resolve(model, [nodeAddresses(model).get(owner)!, ...rest].filter(Boolean).join('/'));
  };
  if (address.startsWith('@')) {
    const [label, ...rest] = address.split('/');
    const id = labels.get(label!);
    if (id === undefined) {
      throw new ProjectError('not_found', `No label ${label} was defined earlier in this batch.`, { address, labels: [...labels.keys()] });
    }
    return inDraft(id, rest);
  }
  const [prefix, field] = [...added].find(([each]) => address === each || address.startsWith(`${each}/`)) ?? [];
  if (field) return inDraft(field.owner, [field.field, ...address.slice(prefix!.length).split('/').filter(Boolean)]);

  const target = resolve(base, address);
  if (target.kind === 'node') return target;
  if (target.kind === 'collection') return { ...target, field: draft.fieldName(target.owner.id, target.field) };
  return { ...target, fieldPath: [draft.fieldName(target.owner.id, target.fieldPath[0]!), ...target.fieldPath.slice(1)] };
}

function resolve(model: ProjectModel, address: string): Resolved {
  try {
    return resolveAddress(model, address);
  } catch (error) {
    const parent = error instanceof ProjectError && error.code === 'not_found' ? error.details.parent : undefined;
    if (typeof parent !== 'string' || resolveAddress(model, parent).kind !== 'node') throw error;
    throw new ProjectError('not_found', (error as ProjectError).message,
      { ...(error as ProjectError).details, hint: 'Check the name. To add a new field, use addField.' });
  }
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
  const current = context.draft.node(node.id);
  const read = (name: string) => context.draft.getText({ owner: { id: node.id }, fieldPath: [name] });
  const texts = Object.entries(fieldsOf(current, node.type)).flatMap(([name, { kind }]) => (kind === 'text' ? [name] : []));
  const label = ['title', 'name'].find((name) => texts.includes(name));
  if (label) return [read(label)];
  if (!texts.length) throw new ProjectError('invalid_slug', `This ${node.type ?? 'node'} has no text to derive a slug from; use setSlug.`);
  return [read(texts[0]!), 8];
}

/** Reports a duplicate sibling slug in the final state as a collision, naming the operation that caused it. */
function assertNoCollisions(
  model: ProjectModel, placements: readonly Placement[], addresses: ReadonlyMap<string, string>,
): void {
  for (const problem of validateProject(model)) {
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
  readonly array: Record<string, unknown>[]; readonly type: NodeType | undefined; readonly ownerId: string;
} {
  const target = resolveTarget(context, address);
  if (target.kind !== 'collection') {
    throw new ProjectError('wrong_kind', `Expected a collection address, not a ${target.kind}.`,
      { address, expected: ['collection'], actual: target.kind });
  }
  if (target.type === annotationType) {
    throw invalid('Annotations are created with annotate, not inserted or moved.', { address });
  }
  return { array: context.draft.node(target.owner.id)[target.field] as Record<string, unknown>[], type: target.type, ownerId: target.owner.id };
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

/**
 * Gives a new node and every node inside it a fresh identity and a type, and each
 * of its texts an ID. Says where it differs from its guide, which may be a mistake.
 */
function materialize(context: Context, value: Record<string, unknown>, type: NodeType | undefined): Record<string, unknown> {
  if ('$id' in value) throw invalid('New nodes get their $id from the API; leave it out of value.');
  const node: Record<string, unknown> = { $id: crypto.randomUUID(), ...(type === undefined ? {} : { $type: type }), ...value };
  const guide = guideFor(typeOf(node));
  for (const [name, item] of Object.entries(value)) {
    if (!name.startsWith('$')) node[name] = newValue(context, name, item, guide && Object.hasOwn(guide, name) ? guide[name] : undefined);
  }
  if (guide) {
    const extra = Object.keys(value).filter((name) => !name.startsWith('$') && !Object.hasOwn(guide, name));
    const missing = Object.entries(guide).filter(([name, spec]) => !(name in value) && !(spec.kind === 'text' && spec.optional)).map(([name]) => name);
    const note = [
      ...(extra.length ? [`has ${extra.join(', ')}, which the guide for ${String(node.$type)} does not mention`] : []),
      ...(missing.length ? [`has no ${missing.join(' or ')}, which the guide for ${String(node.$type)} does`] : []),
    ].join('; it ');
    const text = `Operation ${context.index}: the new ${String(node.$type)} ${note}. This is allowed; check that it is what you meant.`;
    if (note && !context.notes.includes(text)) context.notes.push(text);
  }
  return node;
}

/** What a new field holds: a text for words, and new nodes for a list. */
function newValue(context: Context, name: string, value: unknown, guide?: FieldSpec): unknown {
  if (typeof value === 'string') return context.draft.addText(value);
  if (isPlainValue(value)) return value;
  if (Array.isArray(value) && value.every(isRecord)) {
    return value.map((member) => materialize(context, member, guide?.kind === 'collection' ? guide.type : undefined));
  }
  throw invalid(`${name} must be words, a number, true or false, or a list of nodes.`, { field: name });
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
  if (!isRecord(op.value)) throw invalid('value must be an object: the new node, with its $slug and fields.');
  if (!isValidSlug(op.value.$slug)) {
    throw new ProjectError('invalid_slug', `The new node needs a valid $slug, not ${JSON.stringify(op.value.$slug)}.`,
      { slug: op.value.$slug, pattern: '[a-z][a-z0-9]*(?:-[a-z0-9]+)*' });
  }
  const node = materialize(context, op.value, target.type);
  target.array.splice(insertionIndex(context, op, target.array), 0, node);
  context.draft.register(node);
  if (label !== undefined) context.labels.set(label, node.$id as string);
  context.notes.push(`Operation ${context.index}: inserted a ${typeOf(node) ?? 'node'} into ${address}${label ? ` as ${label}` : ''}.`);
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
  if (first.type === annotationType) throw invalid('Annotations cannot be moved.', { node: address });
  let ids = [first.id];
  if (op.through !== undefined) {
    const through = string(op, 'through');
    const parent = address.slice(0, address.lastIndexOf('/'));
    if (address.startsWith('@') || through.startsWith('@') || through.slice(0, through.lastIndexOf('/')) !== parent) {
      throw invalid('node and through must be base addresses of siblings in the same collection.', { node: address, through });
    }
    const last = member(context, through, 'through');
    const items = (resolveAddress(context.base, parent) as Extract<Resolved, { kind: 'collection' }>).items;
    const [from, to] = [items.findIndex((item) => item.$id === first.id), items.findIndex((item) => item.$id === last.id)];
    if (to < from) throw invalid('through must come after node in the collection.', { node: address, through });
    ids = items.slice(from, to + 1).map((item) => String(item.$id));
  }
  const target = destination(context, string(op, 'toCollection'));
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

/** A node that can have any fields, and the address and name of one of them. */
function fieldOwner(context: Context, address: string): { readonly node: Record<string, unknown>; readonly id: string; readonly name: string } {
  const at = address.lastIndexOf('/');
  const name = address.slice(at + 1);
  const owner = resolveTarget(context, at < 0 ? '' : address.slice(0, at));
  if (owner.kind !== 'node') {
    throw new ProjectError('wrong_kind', `Only a node can have fields, not a ${owner.kind}.`,
      { address, expected: ['node address, then / and the field'], actual: owner.kind });
  }
  assertOrdinaryField(owner.address, owner.type, name);
  return { node: context.draft.node(owner.id), id: owner.id, name };
}

function assertOrdinaryField(owner: string, type: NodeType | undefined, name: string): void {
  if (type === annotationType || (owner === '' && name === 'annotations')) {
    throw invalid('The API looks after annotations. Use annotate, and remove for a whole one.');
  }
}

function assertNewField(node: Readonly<Record<string, unknown>>, name: string): void {
  if (!isValidSlug(name)) {
    throw invalid(`Invalid field name ${JSON.stringify(name)}: use lowercase words joined by hyphens.`, { pattern: '[a-z][a-z0-9]*(?:-[a-z0-9]+)*' });
  }
  if (node[name] !== undefined) throw new ProjectError('collision', `This node already has a field ${name}.`, { field: name });
}

/**
 * addField gives a node a new field. Later operations in the batch can use its
 * address, although the base revision does not have it.
 */
function addField(context: Context, op: Args): void {
  allowOnly(op, ['field', 'value']);
  const address = string(op, 'field');
  const { node, id, name } = fieldOwner(context, address);
  assertNewField(node, name);
  if (!('value' in op)) throw invalid('addField requires value: words, a number, true or false, or a list of nodes, such as [].');
  const guide = guideFor(typeOf(node));
  node[name] = newValue(context, name, op.value, guide && Object.hasOwn(guide, name) ? guide[name] : undefined);
  context.draft.register(node);
  if (!address.startsWith('@')) context.added.set(address, { owner: id, field: name });
  context.notes.push(`Operation ${context.index}: added ${address}.`);
}

/** removeField and renameField. A list must be empty before it is removed, so that no node is lost by accident. */
function changeField(context: Context, op: Args): void {
  const { draft, notes, index } = context;
  const removing = op.op === 'removeField';
  allowOnly(op, removing ? ['field'] : ['field', 'name']);
  const address = string(op, 'field');
  const target = resolveTarget(context, address);
  if (target.kind === 'node') {
    throw new ProjectError('wrong_kind', `${String(op.op)} expects a field, not a node.`, { address, expected: ['field'], actual: 'node' });
  }
  const { id } = target.owner;
  const field = target.kind === 'collection' ? target.field : target.fieldPath[0]!;
  assertOrdinaryField(target.owner.address, target.owner.type, field);
  const node = draft.node(id);
  const notesOnIt = (Array.isArray(draft.document.annotations) ? draft.document.annotations as any[] : [])
    .filter(({ target: { $ref } }) => $ref.nodeId === id && $ref.field === field);
  if (!removing) {
    const name = string(op, 'name');
    assertOrdinaryField(target.owner.address, target.owner.type, name);
    assertNewField(node, name);
    draft.renameField(id, field, name);
    const [given] = [...context.added].find(([, each]) => each.owner === id && each.field === field) ?? [];
    if (given !== undefined) context.added.set(given, { owner: id, field: name });
    for (const { target: { $ref } } of notesOnIt) $ref.field = name;
    notes.push(`Operation ${index}: ${address} is now called ${name}.`);
    return;
  }
  const left = target.kind === 'collection' ? (node[field] as unknown[]).length : 0;
  if (left) throw invalid(`${address} still holds ${left} node(s). Move or remove them first.`, { address, count: left });
  const attached = notesOnIt.filter(({ range }) => range !== null);
  for (const annotation of attached) Object.assign(annotation, { range: null, touched: true });
  draft.renameField(id, field, null);
  notes.push(`Operation ${index}: removed ${address}${attached.length ? `; ${attached.length} annotation(s) on it are now detached` : ''}.`);
}

/** setType says what a node is, or with null that it is nothing in particular. Its fields stay as they are. */
function setType(context: Context, op: Args): void {
  allowOnly(op, ['node', 'type']);
  const address = string(op, 'node');
  const target = resolveTarget(context, address);
  if (target.kind !== 'node' || target.type === annotationType) {
    throw new ProjectError('wrong_kind', 'setType expects a node that is not an annotation.',
      { address, expected: ['node'], actual: target.kind === 'node' ? annotationType : target.kind });
  }
  if (op.type !== null && !isValidType(op.type)) {
    throw invalid('type must be lowercase words joined by hyphens, or null for none.', { type: op.type });
  }
  const node = context.draft.node(target.id);
  if (op.type === null) delete node.$type;
  else node.$type = op.type;
}
