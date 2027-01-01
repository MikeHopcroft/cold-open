import { isValidText, splitsPair } from './characters.ts';
import { annotationFields, annotationType, guideFor, isRecord } from './guides.ts';
import type { FieldSpec, NodeType, TypeFields } from './guides.ts';
import { sha256Hex } from './hash.ts';
import { serializeProject } from './serialize.ts';

export const projectFormat = 'cold-open/3';
export const maxSegmentLength = 64;
export const maxAddressLength = 240;

const segmentPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const reservedPattern = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|project|project-json)$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export type ErrorCode =
  | 'stale_revision' | 'invalid_cursor' | 'not_found' | 'invalid_address' | 'wrong_kind'
  | 'no_match' | 'ambiguous_match' | 'collision' | 'invalid_slug' | 'path_too_long'
  | 'schema_violation' | 'invalid_argument' | 'unsupported';

export class ProjectError extends Error {
  readonly code: ErrorCode;
  readonly details: Readonly<Record<string, unknown>>;

  constructor(code: ErrorCode, message: string, details: Readonly<Record<string, unknown>> = {}) {
    super(message);
    this.name = 'ProjectError';
    this.code = code;
    this.details = details;
  }
}

// The model.

export interface ProjectModel {
  /** The tree of nodes. Each text field holds `{ "$text": <text ID> }`. */
  readonly document: Record<string, unknown>;
  /**
   * The words of every text, by ID. An ID stays with a text while its words, its
   * node's place, or its field's name change. It means nothing by itself.
   */
  readonly texts: ReadonlyMap<string, string>;
}

/** The ID in a text field's value, or undefined if it is not one. */
function textId(value: unknown): string | undefined {
  return isRecord(value) && typeof value.$text === 'string' && Object.keys(value).length === 1 ? value.$text : undefined;
}

/** The IDs of all texts in part of a document. */
export function textsWithin(value: unknown, found = new Set<string>()): Set<string> {
  const id = textId(value);
  if (id !== undefined) found.add(id);
  else if (value !== null && typeof value === 'object') Object.values(value).forEach((item) => textsWithin(item, found));
  return found;
}

/** What a node says it is. Annotations do not say, and nothing else can claim to be one. */
export function typeOf(node: Readonly<Record<string, unknown>>): NodeType | undefined {
  return typeof node.$type === 'string' && node.$type !== annotationType ? node.$type : undefined;
}

/** The type of a node in a field. */
export function typeIn(spec: FieldSpec, node: Readonly<Record<string, unknown>>): NodeType | undefined {
  return spec.kind === 'collection' && spec.type === annotationType ? annotationType : typeOf(node);
}

/**
 * What each of a node's fields holds. Its form says so: words are a text, a list
 * holds nodes, and so on. Those that the type's guide mentions come first, in its
 * order, and then the rest by name. Only annotations have a fixed set of fields.
 */
export function fieldsOf(node: Readonly<Record<string, unknown>>, type: NodeType | undefined = typeOf(node)): TypeFields {
  if (type === annotationType) return annotationFields;
  const guide = guideFor(type) ?? {};
  const present = Object.keys(node).filter((name) => !name.startsWith('$') && node[name] !== undefined);
  const names = [...Object.keys(guide).filter((name) => present.includes(name)),
    ...present.filter((name) => !Object.hasOwn(guide, name)).sort()];
  return Object.fromEntries(names.map((name) => {
    const isAnnotations = name === 'annotations' && Object.hasOwn(node, '$format');
    return [name, isAnnotations ? { kind: 'collection', type: annotationType } : specOf(node[name], guide[name])];
  }));
}

const plainValue: FieldSpec = {
  kind: 'value', description: 'words, a number, true or false, or a list of nodes',
  check: (value) => typeof value === 'boolean' || Number.isFinite(value),
};

function specOf(value: unknown, guide: FieldSpec | undefined): FieldSpec {
  if (typeof value === 'string' || (isRecord(value) && ('$text' in value || '$file' in value))) return { kind: 'text' };
  if (Array.isArray(value)) {
    const [type, ...others] = new Set(value.map((member) => (isRecord(member) ? typeOf(member) : undefined)));
    return { kind: 'collection', type: (guide?.kind === 'collection' ? guide.type : undefined) ?? (others.length ? undefined : type) };
  }
  return isRecord(value) && '$id' in value ? { kind: 'node', type: typeOf(value) } : plainValue;
}

/** Whether two models are the same project, whatever order their fields are in. */
export function sameProject(a: ProjectModel, b: ProjectModel): boolean {
  return a.texts.size === b.texts.size && [...a.texts].every(([id, text]) => b.texts.get(id) === text)
    && serializeProject(a.document) === serializeProject(b.document);
}

// Addresses.

/** True for lowercase words joined by hyphens, as in field names and slugs. */
export function isSegment(name: string): boolean {
  return segmentPattern.test(name);
}

/** True when `slug` may name a node: lowercase kebab-case, not reserved, within the length limit. */
export function isValidSlug(slug: unknown): slug is string {
  return typeof slug === 'string' && segmentPattern.test(slug) && !reservedPattern.test(slug)
    && slug.length <= maxSegmentLength;
}

/** True when `type` may be a node's $type. No other node can claim to be an annotation. */
export function isValidType(type: unknown): type is NodeType {
  return isValidSlug(type) && type !== annotationType;
}

/**
 * Derives a slug from a title, name, or text (schema.md, "Slug creation and
 * freshening"): NFKD, drop combining marks, lowercase, split on runs outside
 * a-z0-9, then the longest run of whole words, up to `maxWords`, fitting 64
 * characters. Never truncates a word or adds a disambiguator; an unusable
 * result is an invalid_slug error carrying what was derived.
 */
export function deriveSlug(source: string, maxWords = Number.POSITIVE_INFINITY): string {
  const words = source.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .split(/[^a-z0-9]+/).filter(Boolean).slice(0, maxWords);
  const fail = (reason: string, derived: string) =>
    new ProjectError('invalid_slug', `Cannot derive a slug: ${reason}. Choose one with setSlug.`, { derived, source });
  if (!words.length) throw fail('the text has no letters or digits', '');
  if (words[0]!.length > maxSegmentLength) throw fail(`its first word exceeds ${maxSegmentLength} characters`, words[0]!);
  let slug = words[0]!;
  for (const word of words.slice(1)) {
    if (slug.length + 1 + word.length > maxSegmentLength) break;
    slug += `-${word}`;
  }
  if (!/^[a-z]/.test(slug)) throw fail('a slug must start with a letter', slug);
  if (reservedPattern.test(slug)) throw fail(`${slug} is reserved`, slug);
  return slug;
}

/** The wanted slug, or the first free one with a number after it: `tea`, `tea-2`, `tea-3`. */
export function freeSlug(wanted: string, others: Iterable<string>): string {
  const taken = new Set(others);
  let slug = wanted;
  for (let number = 2; taken.has(slug); number++) {
    const ending = `-${number}`;
    let base = wanted.slice(0, maxSegmentLength - ending.length).replace(/-+$/, '');
    if (!isValidSlug(base + ending)) base = 'item';
    slug = base + ending;
  }
  return slug;
}

export function parseAddress(address: string): string[] {
  if (address === '') return [];
  const segments = address.split('/');
  const invalid = segments.find((segment) => !segmentPattern.test(segment) || reservedPattern.test(segment));
  if (invalid !== undefined) {
    throw new ProjectError('invalid_address', `Invalid address segment "${invalid}" in ${address}`, { address });
  }
  const long = segments.find((segment) => segment.length > maxSegmentLength);
  if (long !== undefined) {
    throw new ProjectError('path_too_long', `Address segment exceeds ${maxSegmentLength} characters`,
      { path: address, length: long.length, limit: maxSegmentLength });
  }
  if (address.length > maxAddressLength) {
    throw new ProjectError('path_too_long', `Address exceeds ${maxAddressLength} characters`,
      { path: address, length: address.length, limit: maxAddressLength });
  }
  return segments;
}

export interface Owner {
  readonly id: string;
  readonly type: NodeType | undefined;
  readonly address: string;
}

export type Resolved =
  | { readonly kind: 'node'; readonly address: string; readonly type: NodeType | undefined; readonly id: string;
      readonly value: Record<string, unknown>; readonly position?: number }
  | { readonly kind: 'collection'; readonly address: string; readonly owner: Owner; readonly field: string;
      /** What its guide says it holds, or else what all of its nodes are. */
      readonly type: NodeType | undefined; readonly items: readonly Record<string, unknown>[] }
  | { readonly kind: 'textField'; readonly address: string; readonly owner: Owner;
      readonly fieldPath: readonly string[]; readonly textId: string; readonly text: string }
  | { readonly kind: 'valueField'; readonly address: string; readonly owner: Owner;
      readonly fieldPath: readonly string[]; readonly value: unknown };

function child(address: string, segment: string): string {
  return address ? `${address}/${segment}` : segment;
}

function notFound(address: string, message: string, details: Record<string, unknown> = {}): ProjectError {
  return new ProjectError('not_found', message, { address, ...details });
}

/** Up to five candidates, ranked by hyphen-separated words shared with `wanted`. */
function suggest(wanted: string, candidates: readonly string[]): string[] {
  const words = new Set(wanted.split('-'));
  const score = (candidate: string): number => candidate.split('-').filter((word) => words.has(word)).length;
  return candidates
    .map((candidate, index) => ({ candidate, index, score: score(candidate) }))
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, 5)
    .map(({ candidate }) => candidate);
}

/** The ID and words of a text field's value. */
export function textValue(model: ProjectModel, value: unknown, address: string): { readonly textId: string; readonly text: string } {
  const id = textId(value);
  const text = id === undefined ? undefined : model.texts.get(id);
  if (text === undefined) throw notFound(address, `Missing text for ${address}`);
  return { textId: id!, text };
}

export type WalkItem =
  | { readonly kind: 'node'; readonly address: string; readonly type: NodeType | undefined; readonly id: string;
      readonly value: Record<string, unknown>; readonly depth: number;
      /** 1-based position within its collection; absent for nodes outside collections. */
      readonly position?: number }
  | { readonly kind: 'textField'; readonly address: string; readonly owner: Owner;
      readonly fieldPath: readonly string[]; readonly textId: string; readonly text: string;
      readonly depth: number };

function* walkFields(
  model: ProjectModel, container: Record<string, unknown>, fields: TypeFields,
  owner: Owner, address: string, fieldPath: readonly string[], depth: number,
): Generator<WalkItem> {
  for (const [field, spec] of Object.entries(fields)) {
    const value = container[field];
    if (value === undefined) continue;
    const fieldAddress = child(address, field);
    const path = [...fieldPath, field];
    switch (spec.kind) {
      case 'text':
        yield { kind: 'textField', address: fieldAddress, owner, fieldPath: path, depth,
          ...textValue(model, value, fieldAddress) };
        break;
      case 'record':
        yield* walkFields(model, value as Record<string, unknown>, spec.fields, owner, fieldAddress, path, depth);
        break;
      case 'node':
        yield* walkNode(model, value as Record<string, unknown>, spec.type, fieldAddress, depth + 1);
        break;
      case 'collection':
        for (const [index, member] of (value as Record<string, unknown>[]).entries()) {
          yield* walkNode(model, member, typeIn(spec, member), child(fieldAddress, String(member.$slug)), depth + 1, index + 1);
        }
        break;
    }
  }
}

function* walkNode(
  model: ProjectModel, value: Record<string, unknown>, type: NodeType | undefined, address: string, depth: number,
  position?: number,
): Generator<WalkItem> {
  const id = String(value.$id);
  yield { kind: 'node', address, type, id, value, depth, ...(position !== undefined ? { position } : {}) };
  yield* walkFields(model, value, fieldsOf(value, type), { id, type, address }, address, [], depth);
}

/**
 * Visits nodes and text fields at and below a resolved address, in narrative
 * and presentation order. Depth is relative: a collection's members are at depth 1.
 */
export function* walkProject(model: ProjectModel, start: Resolved): Generator<WalkItem> {
  switch (start.kind) {
    case 'node':
      yield* walkNode(model, start.value, start.type, start.address, 0, start.position);
      break;
    case 'collection':
      for (const [index, member] of start.items.entries()) {
        yield* walkNode(model, member, typeIn(start, member), child(start.address, String(member.$slug)), 1, index + 1);
      }
      break;
    case 'textField':
      yield { ...start, depth: 0 };
      break;
  }
}

/** Resolves a logical address against a valid model. */
export function resolveAddress(model: ProjectModel, address: string): Resolved {
  const segments = parseAddress(address);
  let value = model.document;
  let owner: Owner = { id: String(value.$id), type: typeOf(value), address: '' };
  let fields = fieldsOf(value, owner.type);
  let container = value;
  let fieldPath: string[] = [];
  let current = '';
  let position: number | undefined;
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]!;
    const spec = Object.hasOwn(fields, segment) ? fields[segment] : undefined;
    const parent = current;
    current = child(current, segment);
    if (!spec || container[segment] === undefined) {
      throw notFound(address, `No field at ${current}`, { parent, suggestions: suggest(segment, Object.keys(fields)) });
    }
    const item = container[segment];
    const last = i === segments.length - 1;
    if (spec.kind === 'text' || spec.kind === 'value') {
      if (!last) throw notFound(address, `${current} is a field and has no children`);
      const path = [...fieldPath, segment];
      if (spec.kind === 'value') return { kind: 'valueField', address, owner, fieldPath: path, value: item };
      return { kind: 'textField', address, owner, fieldPath: path, ...textValue(model, item, address) };
    }
    if (spec.kind === 'record') {
      if (last) return { kind: 'valueField', address, owner, fieldPath: [...fieldPath, segment], value: item };
      fields = spec.fields;
      container = item as Record<string, unknown>;
      fieldPath = [...fieldPath, segment];
      continue;
    }
    position = undefined;
    value = item as Record<string, unknown>;
    if (spec.kind === 'collection') {
      const items = item as Record<string, unknown>[];
      if (last) return { kind: 'collection', address, type: spec.type, owner, field: segment, items };
      const slug = segments[++i]!;
      const collection = current;
      current = child(current, slug);
      const index = items.findIndex(({ $slug }) => $slug === slug);
      if (index === -1) {
        throw notFound(address, `No ${spec.type ?? 'node'} at ${current}`,
          { parent: collection, suggestions: suggest(slug, items.map((other) => String(other.$slug))) });
      }
      value = items[index]!;
      position = index + 1;
    }
    owner = { id: String(value.$id), type: typeIn(spec, value), address: current };
    fields = fieldsOf(value, owner.type);
    container = value;
    fieldPath = [];
  }
  return { kind: 'node', address, type: owner.type, id: owner.id, value, ...(position !== undefined ? { position } : {}) };
}

// Whole-project validation.

export interface ValidationIssue {
  readonly address: string;
  readonly rule: string;
  readonly message: string;
}

interface ValidationContext {
  readonly model: ProjectModel;
  readonly issues: ValidationIssue[];
  readonly identities: Set<string>;
  readonly referenced: Set<string>;
  /** Every node with a valid identity, for checking references after the walk. */
  readonly nodes: Map<string, { readonly value: Record<string, unknown>; readonly type: NodeType | undefined; readonly address: string }>;
}

function issue(context: ValidationContext, address: string, rule: string, message: string): void {
  context.issues.push({ address, rule, message });
}

function checkText(context: ValidationContext, address: string, value: string): void {
  if (!isValidText(value)) {
    issue(context, address, 'text', 'Text must be well-formed Unicode, with LF line breaks and no null characters.');
  }
}

function validateField(context: ValidationContext, value: unknown, spec: FieldSpec, address: string): void {
  switch (spec.kind) {
    case 'text': {
      const id = textId(value);
      if (id === undefined) {
        issue(context, address, 'type', 'Expected a text.');
        return;
      }
      if (context.referenced.has(id)) issue(context, address, 'duplicate-text', `Text ${id} belongs to two fields.`);
      context.referenced.add(id);
      const content = context.model.texts.get(id);
      if (content === undefined) issue(context, address, 'missing-text', `Missing text ${id}`);
      else checkText(context, address, content);
      return;
    }
    case 'value':
      if (!spec.check(value)) issue(context, address, 'type', `Expected ${spec.description}.`);
      return;
    case 'node':
      validateNode(context, value, spec.type, address, false);
      return;
    case 'collection': {
      if (!Array.isArray(value)) {
        issue(context, address, 'type', 'Expected a list of nodes.');
        return;
      }
      const slugs = new Set<string>();
      for (const member of value) {
        if (!isRecord(member)) {
          issue(context, address, 'type', 'A list can hold only nodes.');
          continue;
        }
        const slug = member.$slug;
        if (!isValidSlug(slug)) {
          issue(context, address, 'slug', `Invalid slug ${JSON.stringify(slug)}.`);
          continue;
        }
        if (slugs.has(slug)) {
          issue(context, child(address, slug), 'duplicate-slug', `Duplicate sibling slug ${slug}.`);
          continue;
        }
        slugs.add(slug);
        validateNode(context, member, typeIn(spec, member), child(address, slug), true);
      }
      return;
    }
    case 'record':
      validateFields(context, value, spec.fields, address);
      return;
  }
}

function validateFields(context: ValidationContext, value: unknown, fields: TypeFields, address: string): void {
  if (!isRecord(value)) {
    issue(context, address, 'type', 'Expected an object.');
    return;
  }
  for (const key of Object.keys(value)) {
    if (!key.startsWith('$') && !Object.hasOwn(fields, key)) {
      issue(context, child(address, key), 'unknown-field', `Unknown field ${key}.`);
    }
  }
  for (const [field, spec] of Object.entries(fields)) {
    const fieldAddress = child(address, field);
    if (fieldAddress.length > maxAddressLength) {
      issue(context, fieldAddress, 'address-length', `Address exceeds ${maxAddressLength} characters.`);
    }
    if (value[field] === undefined) {
      if (!(spec.kind === 'text' && spec.optional)) issue(context, fieldAddress, 'missing-field', `Missing field ${field}.`);
      continue;
    }
    validateField(context, value[field], spec, fieldAddress);
  }
}

function validateNode(context: ValidationContext, value: unknown, type: NodeType | undefined, address: string, member: boolean): void {
  if (!isRecord(value)) {
    issue(context, address, 'type', 'Expected a node.');
    return;
  }
  const root = address === '';
  const annotation = type === annotationType;
  const allowed = new Set(['$id', ...(member ? ['$slug'] : []), ...(root ? ['$format'] : []), ...(annotation ? [] : ['$type'])]);
  for (const key of Object.keys(value)) {
    if (key.startsWith('$')) {
      if (!allowed.has(key)) issue(context, address, 'metadata', `Unexpected metadata ${key}.`);
    } else if (!annotation && !isValidSlug(key)) {
      issue(context, child(address, key), 'field-name', `Invalid field name ${JSON.stringify(key)}.`);
    }
  }
  if (root && value.$format !== projectFormat) {
    issue(context, address, 'format', `Expected $format ${projectFormat}.`);
  }
  if (!annotation && value.$type !== undefined && !isValidType(value.$type)) {
    issue(context, address, 'node-type', `Invalid $type ${JSON.stringify(value.$type)}.`);
  }
  const id = value.$id;
  if (typeof id !== 'string' || !uuidPattern.test(id)) {
    issue(context, address, 'identity', 'Expected a lowercase UUIDv4 $id.');
  } else if (context.identities.has(id)) {
    issue(context, address, 'duplicate-identity', `Duplicate $id ${id}.`);
  } else {
    context.identities.add(id);
    context.nodes.set(id, { value, type, address });
  }
  validateFields(context, value, fieldsOf(value, annotation ? type : typeOf(value)), address);
}

/** SHA-256 of the UTF-8 bytes, as an annotation source version. */
export function textVersion(text: string): string {
  return `sha256:${sha256Hex(text)}`;
}

function validRange(text: string, from: number, to: number): boolean {
  return from < to && to <= text.length && !splitsPair(text, from) && !splitsPair(text, to);
}

/**
 * Checks what the form of each field cannot: each annotation's source range and
 * version agree with its source text, and an attached annotation targets an
 * existing text field outside annotations, with a range inside that text.
 * Detached annotations (range null) must be touched and may name missing targets.
 */
function validateAnnotations(context: ValidationContext): void {
  const annotations = context.model.document.annotations;
  if (!Array.isArray(annotations)) return;
  // A missing text is already reported by the field walk.
  const readText = (value: unknown): string | undefined => context.model.texts.get(textId(value) ?? '');
  for (const annotation of annotations) {
    if (!isRecord(annotation) || typeof annotation.$id !== 'string' || !context.nodes.has(annotation.$id)) continue;
    const { address } = context.nodes.get(annotation.$id)!;
    const source = annotation.source;
    if (isRecord(source)) {
      const sourceText = readText(source.text);
      if (sourceText !== undefined) {
        if (source.version !== textVersion(sourceText)) {
          issue(context, `${address}/source/version`, 'annotation-version', 'source.version must be the sha256 of source.text.');
        }
        if (typeof source.from !== 'number' || typeof source.to !== 'number'
          || !validRange(sourceText, source.from, source.to)) {
          issue(context, `${address}/source`, 'annotation-range', 'source.from and source.to must be a nonempty range in source.text.');
        }
      }
    }
    const range = annotation.range;
    if (range === null) {
      if (annotation.touched !== true) issue(context, `${address}/touched`, 'annotation-detached', 'A detached annotation must be touched.');
      continue;
    }
    const reference = isRecord(annotation.target) && isRecord(annotation.target.$ref) ? annotation.target.$ref : undefined;
    if (!reference || typeof reference.nodeId !== 'string' || typeof reference.field !== 'string') continue;
    const target = context.nodes.get(reference.nodeId);
    const fields = target && target.type !== annotationType ? fieldsOf(target.value) : {};
    if (!target || !Object.hasOwn(fields, reference.field) || fields[reference.field]!.kind !== 'text') {
      issue(context, `${address}/target`, 'annotation-target',
        'An attached annotation must target an existing text field outside annotations.');
      continue;
    }
    const targetText = readText(target.value[reference.field]);
    if (targetText === undefined) {
      issue(context, `${address}/target`, 'annotation-target', 'The annotated text field is missing.');
    } else if (!isRecord(range) || typeof range.from !== 'number' || typeof range.to !== 'number'
      || !validRange(targetText, range.from, range.to)) {
      issue(context, `${address}/range`, 'annotation-range', 'range must be a nonempty range inside the annotated text.');
    }
    if (reference.path !== child(target.address, reference.field)) {
      issue(context, `${address}/target`, 'annotation-path', 'target.$ref.path must be the target field\'s current address.');
    }
  }
}

/** Everything that is wrong with the model; an empty list means it is valid. Not matching a guide is not wrong. */
export function validateProject(model: ProjectModel): ValidationIssue[] {
  const context: ValidationContext = { model, issues: [], identities: new Set(), referenced: new Set(), nodes: new Map() };
  validateNode(context, model.document, typeOf(model.document), '', false);
  validateAnnotations(context);
  for (const id of model.texts.keys()) {
    if (!context.referenced.has(id)) issue(context, '', 'orphan-text', `Text ${id} belongs to no field.`);
  }
  return context.issues;
}

export function assertValidProject(model: ProjectModel): void {
  const issues = validateProject(model);
  if (issues.length) throw schemaError(issues);
}

export function schemaError(issues: readonly ValidationIssue[]): ProjectError {
  return new ProjectError('schema_violation', `Project has ${issues.length} problem(s); first: ${issues[0]!.message}`, { issues });
}
