import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { serializeProject } from './serialize.ts';
import type { WorkspaceFilesystem } from './workspace.ts';

export const projectFormat = 'browser-git-authoring/2';
export const maxSegmentLength = 64;
export const maxAddressLength = 240;

const segmentPattern = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const reservedPattern = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|project|project-json)$/;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const topLevelEntries = new Set(['project.json', 'files', '.git']);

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

// Schema description. Field order within each type is the API's presentation order.
// Code takes the schema as a value so that project-defined type guides can replace
// the built-in default later.

export type NodeType = string;

export type FieldSpec =
  | { readonly kind: 'text'; readonly optional?: boolean }
  | { readonly kind: 'value'; readonly description: string; readonly check: (value: unknown) => boolean }
  | { readonly kind: 'node'; readonly type: NodeType }
  | { readonly kind: 'collection'; readonly type: NodeType }
  | { readonly kind: 'record'; readonly fields: Readonly<Record<string, FieldSpec>> };

export type TypeFields = Readonly<Record<string, FieldSpec>>;

export interface Schema {
  /** The root node's type. */
  readonly root: NodeType;
  readonly types: Readonly<Record<NodeType, TypeFields>>;
}

const text: FieldSpec = { kind: 'text' };
const optionalText: FieldSpec = { kind: 'text', optional: true };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function offset(value: unknown): boolean {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

const boolean: FieldSpec = { kind: 'value', description: 'boolean', check: (v) => typeof v === 'boolean' };
const count: FieldSpec = { kind: 'value', description: 'non-negative integer', check: offset };
const deferred: FieldSpec = {
  kind: 'value', description: 'empty array (schema deferred)', check: (v) => Array.isArray(v) && v.length === 0,
};

export const nodeTypes = {
  project: {
    treatment: optionalText,
    script: { kind: 'node', type: 'script' },
    transcript: deferred,
    fragments: deferred,
    annotations: { kind: 'collection', type: 'annotation' },
  },
  script: {
    title: text,
    subtitle: text,
    author: text,
    characters: { kind: 'collection', type: 'character' },
    acts: { kind: 'collection', type: 'act' },
  },
  act: { title: text, scenes: { kind: 'collection', type: 'scene' } },
  scene: { title: text, text, beats: { kind: 'collection', type: 'beat' } },
  beat: { text },
  character: { name: text, description: optionalText },
  annotation: {
    target: {
      kind: 'value', description: 'text reference outside annotations',
      check: (v) => isRecord(v) && isRecord(v.$ref) && typeof v.$ref.nodeId === 'string'
        && typeof v.$ref.field === 'string' && typeof v.$ref.path === 'string'
        && v.$ref.path !== 'annotations' && !v.$ref.path.startsWith('annotations/'),
    },
    body: text,
    resolved: boolean,
    range: {
      kind: 'value', description: 'null or {from, to}',
      check: (v) => v === null || (isRecord(v) && offset(v.from) && offset(v.to) && (v.from as number) < (v.to as number)),
    },
    touched: boolean,
    source: {
      kind: 'record',
      fields: {
        version: {
          kind: 'value', description: 'sha256 version', check: (v) => typeof v === 'string' && /^sha256:[0-9a-f]{64}$/.test(v),
        },
        text,
        from: count,
        to: count,
      },
    },
  },
} satisfies Readonly<Record<string, TypeFields>>;

/** The built-in schema, used until projects can define their own type guides. */
export const defaultSchema: Schema = { root: 'project', types: nodeTypes };

/** Returns a type's fields, failing if the schema does not define it. */
export function typeFields(schema: Schema, type: NodeType): TypeFields {
  if (!Object.hasOwn(schema.types, type)) throw new Error(`Schema does not define type ${type}.`);
  return schema.types[type]!;
}

/** Checks that a schema's root and every referenced child type are defined. */
export function assertValidSchema(schema: Schema): void {
  typeFields(schema, schema.root);
  const check = (fields: TypeFields): void => {
    for (const spec of Object.values(fields)) {
      if (spec.kind === 'node' || spec.kind === 'collection') typeFields(schema, spec.type);
      if (spec.kind === 'record') check(spec.fields);
    }
  };
  for (const fields of Object.values(schema.types)) check(fields);
}

// Model, loading, and serialization.

export interface ProjectModel {
  /** Parsed `project.json`, including `{ "$file": ... }` references. */
  readonly document: Record<string, unknown>;
  /** Text files keyed by repository-relative path, e.g. `files/25/<id>/text.txt`. */
  readonly files: ReadonlyMap<string, string>;
}

export type ProjectReader = Pick<WorkspaceFilesystem['promises'], 'lstat' | 'readdir' | 'readFile'>;

const decoder = new TextDecoder('utf-8', { fatal: true });

async function readText(fs: ProjectReader, path: string, label: string): Promise<string> {
  try {
    return decoder.decode(await fs.readFile(path));
  } catch (cause) {
    if (cause instanceof TypeError) {
      throw new ProjectError('schema_violation', `Invalid UTF-8 in ${label}`, { path: label });
    }
    throw cause;
  }
}

async function names(fs: ProjectReader, path: string): Promise<string[]> {
  return (await fs.readdir(path)).map((name) => {
    if (typeof name !== 'string') throw new TypeError(`Expected string directory entry at ${path}`);
    return name;
  }).sort();
}

async function readTextFiles(fs: ProjectReader, dir: string, relative: string, files: Map<string, string>): Promise<void> {
  const path = join(dir, ...relative.split('/'));
  const stat = await fs.lstat(path);
  if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) {
    throw new ProjectError('schema_violation', `Project files must be regular files or directories: ${relative}`,
      { path: relative });
  }
  if (stat.isFile()) {
    files.set(relative, await readText(fs, path, relative));
    return;
  }
  for (const name of await names(fs, path)) await readTextFiles(fs, dir, `${relative}/${name}`, files);
}

/** Reads a project from a repository working directory without validating it. */
export async function loadProject(fs: ProjectReader, dir: string): Promise<ProjectModel> {
  const entries = await names(fs, dir);
  const unexpected = entries.filter((name) => !topLevelEntries.has(name));
  if (unexpected.length) {
    throw new ProjectError('schema_violation', `Unexpected project entries: ${unexpected.join(', ')}`,
      { entries: unexpected });
  }
  let document: unknown;
  try {
    document = JSON.parse(await readText(fs, join(dir, 'project.json'), 'project.json'));
  } catch (cause) {
    if (cause instanceof SyntaxError) throw new ProjectError('schema_violation', 'project.json is not valid JSON');
    throw cause;
  }
  if (!isRecord(document)) throw new ProjectError('schema_violation', 'project.json must contain an object');
  const files = new Map<string, string>();
  if (entries.includes('files')) await readTextFiles(fs, dir, 'files', files);
  return { document, files };
}

/** Repository-relative paths and contents that represent the model on disk. */
export function projectFiles(model: ProjectModel): Map<string, string> {
  return new Map([['project.json', serializeProject(model.document)], ...model.files]);
}

export function textFilePath(ownerId: string, fieldPath: readonly string[], filename: unknown): string {
  if (!uuidPattern.test(ownerId)) {
    throw new ProjectError('schema_violation', `Invalid owner identity: ${ownerId}`);
  }
  const steps = [...fieldPath];
  const field = steps.pop();
  if (!field || !fieldPath.every((step) => segmentPattern.test(step))
    || (filename !== `${field}.txt` && filename !== `${field}.md`)) {
    throw new ProjectError('schema_violation', `Expected ${field}.txt or ${field}.md at ${fieldPath.join('/')}`);
  }
  return ['files', ownerId.slice(0, 2), ownerId, ...steps, filename].join('/');
}

/** True exactly when `path` is a path that textFilePath can produce. */
export function isTextFilePath(path: string): boolean {
  const [root, shard, id, ...rest] = path.split('/');
  const filename = /^(.+)\.(?:txt|md)$/.exec(rest.pop() ?? '');
  return root === 'files' && id !== undefined && uuidPattern.test(id) && shard === id.slice(0, 2)
    && filename !== null && [...rest, filename[1]!].every((step) => segmentPattern.test(step));
}

// Addresses.

/** True when `slug` may name a node: lowercase kebab-case, not reserved, within the length limit. */
export function isValidSlug(slug: unknown): slug is string {
  return typeof slug === 'string' && segmentPattern.test(slug) && !reservedPattern.test(slug)
    && slug.length <= maxSegmentLength;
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
  readonly type: NodeType;
  readonly address: string;
}

export type TextStorage =
  | { readonly storage: 'inline' }
  | { readonly storage: 'file'; readonly format: 'txt' | 'md'; readonly path: string };

export type Resolved =
  | { readonly kind: 'node'; readonly address: string; readonly type: NodeType; readonly id: string;
      readonly value: Record<string, unknown>; readonly position?: number }
  | { readonly kind: 'collection'; readonly address: string; readonly type: NodeType; readonly owner: Owner;
      readonly items: readonly Record<string, unknown>[] }
  | { readonly kind: 'textField'; readonly address: string; readonly owner: Owner;
      readonly fieldPath: readonly string[]; readonly text: string; readonly location: TextStorage }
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

/** Returns a text value's content and storage; file references are read from the model. */
export function textValue(
  model: ProjectModel, ownerId: string, fieldPath: readonly string[], value: unknown, address: string,
): { readonly text: string; readonly location: TextStorage } {
  if (typeof value === 'string') return { text: value, location: { storage: 'inline' } };
  const reference = value as { $file: string };
  const path = textFilePath(ownerId, fieldPath, reference.$file);
  const text = model.files.get(path);
  if (text === undefined) throw notFound(address, `Missing text file for ${address}`);
  return { text, location: { storage: 'file', format: reference.$file.endsWith('.md') ? 'md' : 'txt', path } };
}

export type WalkItem =
  | { readonly kind: 'node'; readonly address: string; readonly type: NodeType; readonly id: string;
      readonly value: Record<string, unknown>; readonly depth: number;
      /** 1-based position within its collection; absent for nodes outside collections. */
      readonly position?: number }
  | { readonly kind: 'textField'; readonly address: string; readonly owner: Owner;
      readonly fieldPath: readonly string[]; readonly text: string; readonly location: TextStorage;
      readonly depth: number };

function* walkFields(
  model: ProjectModel, schema: Schema, container: Record<string, unknown>, fields: TypeFields,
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
          ...textValue(model, owner.id, path, value, fieldAddress) };
        break;
      case 'record':
        yield* walkFields(model, schema, value as Record<string, unknown>, spec.fields, owner, fieldAddress, path, depth);
        break;
      case 'node':
        yield* walkNode(model, schema, value as Record<string, unknown>, spec.type, fieldAddress, depth + 1);
        break;
      case 'collection':
        for (const [index, member] of (value as Record<string, unknown>[]).entries()) {
          yield* walkNode(model, schema, member, spec.type, child(fieldAddress, String(member.$slug)), depth + 1, index + 1);
        }
        break;
    }
  }
}

function* walkNode(
  model: ProjectModel, schema: Schema, value: Record<string, unknown>, type: NodeType, address: string, depth: number,
  position?: number,
): Generator<WalkItem> {
  const id = String(value.$id);
  yield { kind: 'node', address, type, id, value, depth, ...(position !== undefined ? { position } : {}) };
  yield* walkFields(model, schema, value, typeFields(schema, type), { id, type, address }, address, [], depth);
}

/**
 * Visits nodes and text fields at and below a resolved address, in narrative
 * and presentation order. Depth is relative: a collection's members are at depth 1.
 */
export function* walkProject(model: ProjectModel, start: Resolved, schema: Schema = defaultSchema): Generator<WalkItem> {
  switch (start.kind) {
    case 'node':
      yield* walkNode(model, schema, start.value, start.type, start.address, 0, start.position);
      break;
    case 'collection':
      for (const [index, member] of start.items.entries()) {
        yield* walkNode(model, schema, member, start.type, child(start.address, String(member.$slug)), 1, index + 1);
      }
      break;
    case 'textField':
      yield { ...start, depth: 0 };
      break;
  }
}

/** Resolves a logical address against a valid model. */
export function resolveAddress(model: ProjectModel, address: string, schema: Schema = defaultSchema): Resolved {
  const segments = parseAddress(address);
  let node = { value: model.document, type: schema.root, address: '' };
  let owner: Owner = { id: String(node.value.$id), type: node.type, address: '' };
  let fields = typeFields(schema, schema.root);
  let container: Record<string, unknown> = node.value;
  let fieldPath: string[] = [];
  let current = '';
  let position: number | undefined;
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i]!;
    const spec = Object.hasOwn(fields, segment) ? fields[segment] : undefined;
    const parent = current;
    current = child(current, segment);
    const value = Object.hasOwn(container, segment) ? container[segment] : undefined;
    if (!spec || value === undefined) {
      const available = Object.keys(fields).filter((field) => container[field] !== undefined);
      throw notFound(address, `No field at ${current}`, { parent, suggestions: suggest(segment, available) });
    }
    const last = i === segments.length - 1;
    if (spec.kind === 'text' || spec.kind === 'value') {
      if (!last) throw notFound(address, `${current} is a field and has no children`);
      const path = [...fieldPath, segment];
      if (spec.kind === 'value') return { kind: 'valueField', address, owner, fieldPath: path, value };
      return { kind: 'textField', address, owner, fieldPath: path, ...textValue(model, owner.id, path, value, address) };
    }
    if (spec.kind === 'record') {
      if (last) return { kind: 'valueField', address, owner, fieldPath: [...fieldPath, segment], value };
      fields = spec.fields;
      container = value as Record<string, unknown>;
      fieldPath = [...fieldPath, segment];
      continue;
    }
    let next: Record<string, unknown>;
    let memberPosition: number | undefined;
    if (spec.kind === 'collection') {
      const items = value as Record<string, unknown>[];
      if (last) return { kind: 'collection', address, type: spec.type, owner, items };
      const slug = segments[++i]!;
      const collection = current;
      current = child(current, slug);
      const index = items.findIndex((item) => item.$slug === slug);
      if (index === -1) {
        throw notFound(address, `No ${spec.type} at ${current}`,
          { parent: collection, suggestions: suggest(slug, items.map((item) => String(item.$slug))) });
      }
      next = items[index]!;
      memberPosition = index + 1;
    } else {
      next = value as Record<string, unknown>;
    }
    position = memberPosition;
    node = { value: next, type: spec.type, address: current };
    owner = { id: String(next.$id), type: spec.type, address: current };
    fields = typeFields(schema, spec.type);
    container = next;
    fieldPath = [];
  }
  return {
    kind: 'node', address, type: node.type, id: owner.id, value: node.value,
    ...(position !== undefined ? { position } : {}),
  };
}

// Whole-project validation.

export interface ValidationIssue {
  readonly address: string;
  readonly rule: string;
  readonly message: string;
}

interface ValidationContext {
  readonly model: ProjectModel;
  readonly schema: Schema;
  readonly issues: ValidationIssue[];
  readonly identities: Set<string>;
  readonly referenced: Set<string>;
  /** Every node with a valid identity, for checking references after the walk. */
  readonly nodes: Map<string, { readonly value: Record<string, unknown>; readonly type: NodeType; readonly address: string }>;
}

function issue(context: ValidationContext, address: string, rule: string, message: string): void {
  context.issues.push({ address, rule, message });
}

function checkText(context: ValidationContext, address: string, value: string): void {
  // With the u flag, this class matches only unpaired surrogates.
  if (value.includes('\r') || /[\uD800-\uDFFF]/u.test(value)) {
    issue(context, address, 'text', 'Text must be LF-normalized, well-formed Unicode.');
  }
}

function validateField(
  context: ValidationContext, value: unknown, spec: FieldSpec, address: string,
  owner: { id: string } | null, fieldPath: readonly string[],
): void {
  switch (spec.kind) {
    case 'text': {
      if (typeof value === 'string') {
        checkText(context, address, value);
        return;
      }
      if (!isRecord(value) || Object.keys(value).length !== 1 || !('$file' in value)) {
        issue(context, address, 'type', 'Expected a string or a single-key { "$file": ... } reference.');
        return;
      }
      if (!owner) return;
      let path: string;
      try {
        path = textFilePath(owner.id, fieldPath, value.$file);
      } catch (cause) {
        issue(context, address, 'file-reference', (cause as Error).message);
        return;
      }
      context.referenced.add(path);
      const content = context.model.files.get(path);
      if (content === undefined) issue(context, address, 'missing-file', `Missing text file ${path}`);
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
        issue(context, address, 'type', `Expected an ordered collection of ${spec.type} nodes.`);
        return;
      }
      const slugs = new Set<string>();
      for (const member of value) {
        const slug = isRecord(member) ? member.$slug : undefined;
        if (!isValidSlug(slug)) {
          issue(context, address, 'slug', `Invalid slug ${JSON.stringify(slug)}.`);
          continue;
        }
        if (slugs.has(slug)) {
          issue(context, child(address, slug), 'duplicate-slug', `Duplicate sibling slug ${slug}.`);
          continue;
        }
        slugs.add(slug);
        validateNode(context, member, spec.type, child(address, slug), true);
      }
      return;
    }
    case 'record':
      validateFields(context, value, spec.fields, address, owner, fieldPath);
      return;
  }
}

function validateFields(
  context: ValidationContext, value: unknown, fields: TypeFields, address: string,
  owner: { id: string } | null, fieldPath: readonly string[],
): void {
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
    validateField(context, value[field], spec, fieldAddress, owner, [...fieldPath, field]);
  }
}

function validateNode(context: ValidationContext, value: unknown, type: NodeType, address: string, member: boolean): void {
  if (!isRecord(value)) {
    issue(context, address, 'type', `Expected a ${type} node.`);
    return;
  }
  const root = type === context.schema.root && address === '';
  const allowed = new Set(['$id', ...(member ? ['$slug'] : []), ...(root ? ['$format'] : [])]);
  for (const key of Object.keys(value)) {
    if (key.startsWith('$') && !allowed.has(key)) issue(context, address, 'metadata', `Unexpected metadata ${key}.`);
  }
  if (root && value.$format !== projectFormat) {
    issue(context, address, 'format', `Expected $format ${projectFormat}.`);
  }
  const id = value.$id;
  let owner: { id: string } | null = null;
  if (typeof id !== 'string' || !uuidPattern.test(id)) {
    issue(context, address, 'identity', 'Expected a lowercase UUIDv4 $id.');
  } else if (context.identities.has(id)) {
    issue(context, address, 'duplicate-identity', `Duplicate $id ${id}.`);
  } else {
    context.identities.add(id);
    context.nodes.set(id, { value, type, address });
    owner = { id };
  }
  validateFields(context, value, typeFields(context.schema, type), address, owner, []);
}

/** SHA-256 of the UTF-8 bytes, as an annotation source version. */
export function textVersion(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

function splitsSurrogate(text: string, offset: number): boolean {
  const before = text.charCodeAt(offset - 1);
  const after = text.charCodeAt(offset);
  return before >= 0xD800 && before <= 0xDBFF && after >= 0xDC00 && after <= 0xDFFF;
}

function validRange(text: string, from: number, to: number): boolean {
  return from < to && to <= text.length && !splitsSurrogate(text, from) && !splitsSurrogate(text, to);
}

/** The text spec at a slash-separated field path, or undefined if it is not a text field. */
function textFieldSpec(schema: Schema, type: NodeType, field: string): FieldSpec | undefined {
  let fields: TypeFields = typeFields(schema, type);
  const steps = field.split('/');
  for (const [index, step] of steps.entries()) {
    const spec = Object.hasOwn(fields, step) ? fields[step] : undefined;
    if (!spec) return undefined;
    if (index === steps.length - 1) return spec.kind === 'text' ? spec : undefined;
    if (spec.kind !== 'record') return undefined;
    fields = spec.fields;
  }
  return undefined;
}

/**
 * Checks what the per-field schema cannot: each annotation's source range and
 * version agree with its source text, and an attached annotation targets an
 * existing text field outside annotations, with a range inside that text.
 * Detached annotations (range null) must be touched and may name missing targets.
 */
function validateAnnotations(context: ValidationContext): void {
  const annotations = context.model.document.annotations;
  if (!Array.isArray(annotations)) return;
  const readText = (ownerId: string, ownerAddress: string, field: string, value: unknown): string | undefined => {
    try {
      return textValue(context.model, ownerId, field.split('/'), value, child(ownerAddress, field)).text;
    } catch {
      return undefined; // A missing file is already reported by the field walk.
    }
  };
  for (const annotation of annotations) {
    if (!isRecord(annotation) || typeof annotation.$id !== 'string' || !context.nodes.has(annotation.$id)) continue;
    const { address, type } = context.nodes.get(annotation.$id)!;
    const fields = typeFields(context.schema, type);
    const source = annotation.source;
    if (fields.source?.kind === 'record' && isRecord(source)) {
      const sourceText = readText(annotation.$id, address, 'source/text', source.text);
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
    // Annotations do not annotate annotations.
    const spec = target && target.type !== type ? textFieldSpec(context.schema, target.type, reference.field) : undefined;
    if (!target || !spec) {
      issue(context, `${address}/target`, 'annotation-target',
        'An attached annotation must target an existing text field outside annotations.');
      continue;
    }
    let value: unknown = target.value;
    for (const step of reference.field.split('/')) value = isRecord(value) ? value[step] : undefined;
    const targetText = value === undefined ? undefined : readText(reference.nodeId, target.address, reference.field, value);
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

/** Returns every schema issue in the model; an empty list means it is valid. */
export function validateProject(model: ProjectModel, schema: Schema = defaultSchema): ValidationIssue[] {
  assertValidSchema(schema);
  const context: ValidationContext = {
    model, schema, issues: [], identities: new Set(), referenced: new Set(), nodes: new Map(),
  };
  validateNode(context, model.document, schema.root, '', false);
  validateAnnotations(context);
  for (const path of model.files.keys()) {
    if (!context.referenced.has(path)) issue(context, '', 'orphan-file', `Unreferenced text file ${path}`);
  }
  return context.issues;
}

export function assertValidProject(model: ProjectModel, schema: Schema = defaultSchema): void {
  const issues = validateProject(model, schema);
  if (issues.length) {
    throw new ProjectError('schema_violation', `Project has ${issues.length} schema issue(s); first: ${issues[0]!.message}`,
      { issues });
  }
}
