import {
  assertValidProject, ProjectError, resolveAddress, textFilePath, typeFields,
} from './project.ts';
import type { ProjectModel, Resolved, Schema } from './project.ts';
import { excerpt, findAll, isBlankQuery } from './textmatch.ts';

/**
 * Applies an edit batch to a copy of a project. Every address resolves against
 * the batch's base revision; operations apply in order to the copy; the final
 * state is validated once. The base model is never modified.
 */

export interface BatchResult {
  readonly model: ProjectModel;
  readonly changes: readonly Record<string, unknown>[];
  readonly notes: readonly string[];
}

type Args = Record<string, unknown>;
type FieldTarget = Extract<Resolved, { kind: 'textField' | 'valueField' }>;

const supported = ['replaceText', 'setField', 'retitle'];
const planned = ['insert', 'move', 'freshenSlug', 'setSlug', 'remove', 'annotate'];
const candidateLimit = 5;
const shortText = 200;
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

/** Edits to annotated text would need annotation remapping, which arrives with annotate. */
function assertNotAnnotated(base: ProjectModel, target: FieldTarget): void {
  const annotations = base.document.annotations;
  if (!Array.isArray(annotations)) return;
  const field = target.fieldPath.join('/');
  const annotated = annotations.filter((annotation: any) =>
    annotation?.target?.$ref?.nodeId === target.owner.id && annotation.target.$ref.field === field);
  if (annotated.length) {
    throw new ProjectError('unsupported', 'Editing annotated text is not supported until annotation remapping exists.', {
      address: target.address, annotations: annotated.map((annotation: any) => `annotations/${annotation.$slug}`),
    });
  }
}

function replaceText(base: ProjectModel, schema: Schema, draft: Draft, op: Args, notes: string[], index: number): FieldTarget {
  allowOnly(op, ['field', 'find', 'replace', 'expectedCount']);
  const target = field(base, schema, string(op, 'field'), ['textField']);
  const find = string(op, 'find');
  const replace = string(op, 'replace');
  if (isBlankQuery(find)) throw invalid('replaceText requires a nonempty find.');
  const expectedCount = op.expectedCount ?? 1;
  if (!Number.isSafeInteger(expectedCount) || (expectedCount as number) < 1) {
    throw invalid('expectedCount must be a positive integer.');
  }
  assertNotAnnotated(base, target);
  const text = draft.getText(target);
  const matches = findAll(text, find);
  if (matches.length === 0) {
    throw new ProjectError('no_match', `No match for ${JSON.stringify(find)} in ${target.address}.`,
      { address: target.address, hint: 'Read or search the field and quote its text exactly.' });
  }
  if (matches.length !== expectedCount) {
    throw new ProjectError('ambiguous_match',
      `Expected ${String(expectedCount)} match(es) of ${JSON.stringify(find)}; found ${matches.length}.`, {
        address: target.address, found: matches.length,
        candidates: matches.slice(0, candidateLimit).map((match) => excerpt(text, match)),
        truncation: { truncated: matches.length > candidateLimit, returned: Math.min(matches.length, candidateLimit),
          total: matches.length },
        hint: 'Quote more surrounding text, or set expectedCount to replace every match.',
      });
  }
  const matched = matches.map(({ from, to }) => text.slice(from, to));
  if (matched.some((value) => curly.test(value)) && straight.test(replace) && !curly.test(replace)) {
    notes.push(`Operation ${index}: the replacement uses straight quotes where the matched text uses curly ones; it was inserted as given.`);
  }
  if (matched.some((value) => value.includes('\n')) && !replace.includes('\n')) {
    notes.push(`Operation ${index}: the match spanned a line break that the replacement does not keep.`);
  }
  let result = text;
  for (const { from, to } of [...matches].reverse()) result = result.slice(0, from) + replace + result.slice(to);
  draft.setText(target, result);
  return target;
}

function setField(base: ProjectModel, schema: Schema, draft: Draft, op: Args): FieldTarget {
  allowOnly(op, ['field', 'value']);
  const target = field(base, schema, string(op, 'field'), ['textField', 'valueField']);
  if (!('value' in op)) throw invalid('setField requires value.');
  if (target.kind === 'textField') {
    if (typeof op.value !== 'string') throw invalid('A text field\'s value must be a string.', { address: target.address });
    assertNotAnnotated(base, target);
    draft.setText(target, op.value);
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
  assertNotAnnotated(base, target);
  draft.setText(target, title);
  notes.push(`Operation ${index}: the slug is unchanged; use freshenSlug to change the address.`);
  return target;
}

function isShort(text: unknown): text is string {
  return typeof text === 'string' && !text.includes('\n') && text.length <= shortText;
}

export function applyBatch(base: ProjectModel, schema: Schema, operations: unknown): BatchResult {
  if (!Array.isArray(operations) || operations.length === 0) throw invalid('operations must be a nonempty array.');
  const draft = new Draft(base);
  const notes: string[] = [];
  const touched = new Map<string, { target: FieldTarget; before: unknown }>();
  for (const [index, raw] of operations.entries()) {
    try {
      if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw invalid('Each operation must be an object.');
      const op = raw as Args;
      const name = op.op;
      if (typeof name !== 'string' || (!supported.includes(name) && !planned.includes(name))) {
        throw invalid(`Unknown operation ${String(name)}.`, { operations: [...supported, ...planned] });
      }
      if (!supported.includes(name)) throw new ProjectError('unsupported', `${name} is not implemented yet.`);
      const target = name === 'replaceText' ? replaceText(base, schema, draft, op, notes, index)
        : name === 'setField' ? setField(base, schema, draft, op)
          : retitle(base, schema, draft, op, notes, index);
      const key = `${target.owner.id}:${target.fieldPath.join('/')}`;
      if (!touched.has(key)) {
        const before = target.kind === 'textField' ? target.text : target.value;
        touched.set(key, { target, before });
      }
    } catch (error) {
      if (error instanceof ProjectError) {
        throw new ProjectError(error.code, `Operation ${index}: ${error.message}`, { ...error.details, operation: index });
      }
      throw error;
    }
  }
  const model: ProjectModel = { document: draft.document, files: draft.files };
  assertValidProject(model, schema);
  const changes: Record<string, unknown>[] = [];
  for (const { target, before } of touched.values()) {
    const after = target.kind === 'textField' ? draft.getText(target) : draft.getValue(target);
    if (JSON.stringify(after) === JSON.stringify(before)) continue;
    const common = { $id: target.owner.id, address: target.address };
    changes.push(target.kind === 'valueField' || (isShort(before) && isShort(after))
      ? { kind: 'fieldChanged', ...common, from: before, to: after }
      : { kind: 'textEdited', ...common });
  }
  return { model, changes, notes };
}
