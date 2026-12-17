import { randomUUID } from 'node:crypto';
import { applyBatch } from './edit.ts';
import { diffFiles, replayJournal, writeBatch } from './journal.ts';
import type { JournalFilesystem, JournalOptions } from './journal.ts';
import {
  assertValidProject, defaultSchema, loadProject, maxAddressLength, maxSegmentLength, ProjectError, projectFiles,
  resolveAddress, textValue, typeFields, walkProject,
} from './project.ts';
import type {
  ErrorCode, FieldSpec, NodeType, ProjectModel, ProjectReader, Schema, TextStorage, WalkItem,
} from './project.ts';
import { excerpt, findAll, isBlankQuery, lineOf } from './textmatch.ts';

export interface Truncation {
  /** True exactly when more items follow this page; `next` then continues. */
  readonly truncated: boolean;
  readonly reason?: 'limit' | 'depth' | 'lines' | 'chars';
  readonly returned: number;
  readonly total: number;
  /** Items before this page, for continuation pages. */
  readonly offset?: number;
  readonly next?: string;
}

export interface ErrorResult {
  readonly error: { readonly code: ErrorCode; readonly message: string; readonly [detail: string]: unknown };
  readonly revision: string;
}

export const defaults = {
  outlineLimit: 50,
  searchLimit: 20,
  readLines: 100,
  maxLimit: 200,
  maxDepth: 10,
  previewChars: 80,
  inlineChars: 120,
  shortTextChars: 200,
  excerptChars: 40,
  cursorCapacity: 100,
} as const;

type PagedTool = 'outline' | 'read' | 'search';
type Args = Record<string, unknown>;

interface CursorState {
  readonly tool: PagedTool;
  readonly args: Args;
  readonly revision: string;
  readonly offset: number;
}

const toolArguments: Readonly<Record<string, readonly string[]>> = {
  outline: ['address', 'depth', 'limit', 'ids', 'revision'],
  read: ['address', 'lines', 'revision'],
  search: ['query', 'scope', 'types', 'fields', 'caseSensitive', 'wholeWord', 'summary', 'limit', 'revision'],
  more: ['cursor', 'limit'],
  describe: ['type'],
  edit: ['revision', 'operations', 'dryRun'],
};

interface Writer {
  readonly fs: JournalFilesystem;
  readonly dir: string;
  readonly journal: JournalOptions;
}

function invalid(message: string, details: Args = {}): ProjectError {
  return new ProjectError('invalid_argument', message, details);
}

function requireString(name: string, value: unknown): string {
  if (typeof value !== 'string') throw invalid(`${name} must be a string.`);
  return value;
}

function optionalStrings(name: string, value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.length || !value.every((item) => typeof item === 'string')) {
    throw invalid(`${name} must be a nonempty array of strings.`);
  }
  return value;
}

function optionalBoolean(name: string, value: unknown): boolean {
  if (value === undefined) return false;
  if (typeof value !== 'boolean') throw invalid(`${name} must be true or false.`);
  return value;
}

function integer(name: string, value: unknown, fallback: number, min: number, max: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || (value as number) < min || (value as number) > max) {
    const range = max === Number.MAX_SAFE_INTEGER
      ? (min === 1 ? 'a positive integer' : `an integer of at least ${min}`)
      : `an integer from ${min} to ${max}`;
    throw invalid(`${name} must be ${range}.`);
  }
  return value as number;
}

function lines(text: string): string[] {
  if (text === '') return [];
  const result = text.split('\n');
  if (text.endsWith('\n')) result.pop();
  return result;
}

function preview(text: string): string {
  const collapsed = text.replace(/\s+/g, ' ').trim();
  return collapsed.length > defaults.previewChars ? `${collapsed.slice(0, defaults.previewChars).trimEnd()}…` : collapsed;
}

function isShort(text: string): boolean {
  return !text.includes('\n') && text.length <= defaults.inlineChars;
}

function format(location: TextStorage): { storage: 'inline' | 'file'; format: 'txt' | 'md' | null } {
  return location.storage === 'file'
    ? { storage: 'file', format: location.format }
    : { storage: 'inline', format: null };
}

function child(address: string, segment: string): string {
  return address ? `${address}/${segment}` : segment;
}

function describeField(name: string, spec: FieldSpec): Args {
  switch (spec.kind) {
    case 'text': return { name, kind: 'text', ...(spec.optional ? { optional: true } : {}) };
    case 'value': return { name, kind: 'value', description: spec.description };
    case 'node': return { name, kind: 'node', type: spec.type };
    case 'collection': return { name, kind: 'collection', type: spec.type };
    case 'record': return {
      name, kind: 'record', fields: Object.entries(spec.fields).map(([field, inner]) => describeField(field, inner)),
    };
  }
}

/**
 * Tools over one validated project. Methods throw ProjectError; `invoke` is
 * the tool boundary that validates argument names and returns ErrorResult.
 * Sessions opened with `openWritable` also accept edit batches.
 */
export class ProjectSession {
  #model: ProjectModel;
  readonly #schema: Schema;
  readonly #writer: Writer | undefined;
  readonly #nonce = randomUUID().slice(0, 8);
  #counter = 1;
  #queue: Promise<unknown> = Promise.resolve();
  readonly #cursors = new Map<string, CursorState>();

  constructor(model: ProjectModel, schema: Schema = defaultSchema, writer?: Writer) {
    assertValidProject(model, schema);
    this.#model = model;
    this.#schema = schema;
    this.#writer = writer;
  }

  static async open(fs: ProjectReader, dir: string, schema: Schema = defaultSchema): Promise<ProjectSession> {
    return new ProjectSession(await loadProject(fs, dir), schema);
  }

  /**
   * Opens a session that can edit. Any journal left by an interrupted batch is
   * replayed first. Set `journal.unlinkBeforeReplace` only for in-memory filesystems.
   */
  static async openWritable(
    fs: JournalFilesystem, dir: string, options: { schema?: Schema; journal?: JournalOptions } = {},
  ): Promise<ProjectSession> {
    await replayJournal(fs, dir, options.journal);
    return new ProjectSession(await loadProject(fs.promises, dir), options.schema ?? defaultSchema,
      { fs, dir, journal: options.journal ?? {} });
  }

  get revision(): string {
    return `${this.#nonce}.${this.#counter}`;
  }

  async invoke(tool: string, args: unknown = {}): Promise<Args | ErrorResult> {
    try {
      const allowed = toolArguments[tool];
      if (!allowed || !Object.hasOwn(toolArguments, tool)) throw new ProjectError('unsupported', `Unknown tool ${tool}.`);
      if (args === null || typeof args !== 'object' || Array.isArray(args)) throw invalid('Arguments must be an object.');
      const unknown = Object.keys(args).filter((key) => !allowed.includes(key));
      if (unknown.length) throw invalid(`Unknown argument(s) for ${tool}: ${unknown.join(', ')}.`, { allowed });
      const input = args as never;
      switch (tool) {
        case 'outline': return this.outline(input);
        case 'read': return this.read(input);
        case 'search': return this.search(input);
        case 'more': return this.more(input);
        case 'edit': return await this.edit(input);
        default: return this.describe(input);
      }
    } catch (error) {
      if (!(error instanceof ProjectError)) throw error;
      return { error: { code: error.code, message: error.message, ...error.details }, revision: this.revision };
    }
  }

  /** Applies an edit batch atomically. Batches run one at a time, in call order. */
  edit(args: { revision: string; operations: unknown[]; dryRun?: boolean }): Promise<Args> {
    const run = this.#queue.then(() => this.#edit(args));
    this.#queue = run.catch(() => undefined);
    return run;
  }

  async #edit(args: { revision: string; operations: unknown[]; dryRun?: boolean }): Promise<Args> {
    if (!this.#writer) throw new ProjectError('unsupported', 'This session is read-only; open it with openWritable.');
    const revision = requireString('revision', args.revision);
    if (revision !== this.revision) {
      throw new ProjectError('stale_revision', 'The project changed since that revision.',
        { current: this.revision, hint: 'Read again, then retry the edit against the current revision.' });
    }
    const dryRun = optionalBoolean('dryRun', args.dryRun);
    const result = applyBatch(this.#model, this.#schema, args.operations);
    const files = diffFiles(projectFiles(this.#model), projectFiles(result.model));
    const effect = {
      written: files.filter((change) => !('delete' in change)).map((change) => change.path),
      deleted: files.filter((change) => 'delete' in change).map((change) => change.path),
    };
    if (dryRun) {
      return { revision: this.revision, dryRun: true, changes: result.changes, notes: result.notes, files: effect };
    }
    if (!files.length) {
      return { revision: this.revision, changes: [], notes: [...result.notes, 'No changes: the project is unchanged.'] };
    }
    const { fs, dir, journal } = this.#writer;
    await writeBatch(fs, dir, files, journal);
    this.#model = result.model;
    this.#counter++;
    return { revision: this.revision, changes: result.changes, notes: result.notes, files: effect };
  }

  outline(args: { address: string; depth?: number; limit?: number; ids?: boolean; revision?: string }, offset = 0): Args {
    this.#checkRevision(args.revision);
    const address = requireString('address', args.address);
    const depth = integer('depth', args.depth, 1, 0, defaults.maxDepth);
    const limit = integer('limit', args.limit, defaults.outlineLimit, 1, defaults.maxLimit);
    const ids = optionalBoolean('ids', args.ids);
    const start = resolveAddress(this.#model, address, this.#schema);
    if (start.kind !== 'node' && start.kind !== 'collection') {
      throw new ProjectError('wrong_kind', `outline accepts a node or collection, not a ${start.kind}.`, {
        address, expected: ['node', 'collection'], actual: start.kind, node: start.owner.address,
        hint: 'Outline the owning node, or read this field.',
      });
    }
    const node = start.kind === 'node'
      ? this.#entry(start.value, start.type, start.address, 0, true)
      : { address, kind: 'collection', type: start.type, count: start.items.length };
    const nodes = [...walkProject(this.#model, start, this.#schema)]
      .filter((item): item is Extract<WalkItem, { kind: 'node' }> =>
        item.kind === 'node' && item.depth >= 1 && item.depth <= depth);
    const page = nodes.slice(offset, offset + limit)
      .map((item) => this.#entry(item.value, item.type, item.address, item.depth, ids));
    return {
      revision: this.revision, node, entries: page,
      truncation: this.#page('outline', { ...args, depth, limit }, offset, page.length, nodes.length, 'limit'),
    };
  }

  read(args: { address: string; lines?: { from: number; to: number }; revision?: string }): Args {
    this.#checkRevision(args.revision);
    const address = requireString('address', args.address);
    const target = resolveAddress(this.#model, address, this.#schema);
    if (args.lines !== undefined && target.kind !== 'textField') {
      const textFields = target.kind === 'node'
        ? Object.entries(typeFields(this.#schema, target.type))
          .filter(([field, spec]) => spec.kind === 'text' && target.value[field] !== undefined)
          .map(([field]) => child(address, field))
        : [];
      throw invalid(`lines is accepted only with a text field, not a ${target.kind}.`, {
        address, ...(textFields.length ? { textFields, hint: 'Read one of textFields with lines.' } : {}),
      });
    }
    switch (target.kind) {
      case 'collection':
        return this.outline({ address, ...(args.revision ? { revision: args.revision } : {}) });
      case 'valueField':
        return { revision: this.revision, address, value: target.value };
      case 'node': {
        const fields: Args = {};
        const children: Args = {};
        this.#summarize(target.value, typeFields(this.#schema, target.type), target.id, address, [], fields, children);
        return {
          revision: this.revision, address, $id: target.id, type: target.type, fields, children,
          annotations: this.#annotations(target.id),
        };
      }
      case 'textField': {
        const all = lines(target.text);
        const requested = args.lines;
        let from = 1;
        let to = Math.min(defaults.readLines, all.length);
        if (requested !== undefined) {
          if (requested === null || typeof requested !== 'object') throw invalid('lines must be {from, to}.');
          from = integer('lines.from', requested.from, 1, 1, Number.MAX_SAFE_INTEGER);
          to = integer('lines.to', requested.to, from, from, Number.MAX_SAFE_INTEGER);
          if (from > all.length) throw invalid(`lines.from exceeds the field's ${all.length} lines.`, { address });
          to = Math.min(to, all.length);
        }
        const selected = all.length ? all.slice(from - 1, to).map((line, i) => [from + i, line]) : [];
        const size = Math.max(to - from + 1, 1);
        // Truncated means more lines follow; earlier lines are evident from the line numbers.
        const truncation: Truncation = to < all.length
          ? {
            truncated: true, reason: 'lines', returned: selected.length, total: all.length,
            next: this.#cursor('read', { address, lines: { from: to + 1, to: to + size } }, 0),
          }
          : { truncated: false, returned: selected.length, total: all.length };
        return {
          revision: this.revision, address, ...format(target.location), lineCount: all.length, lines: selected,
          annotations: this.#annotations(target.owner.id, target.fieldPath.join('/'), target.text),
          truncation,
        };
      }
    }
  }

  search(args: {
    query: string; scope?: string; types?: string[]; fields?: string[]; caseSensitive?: boolean;
    wholeWord?: boolean; summary?: boolean; limit?: number; revision?: string;
  }, offset = 0): Args {
    this.#checkRevision(args.revision);
    const query = requireString('query', args.query);
    if (!query || isBlankQuery(query)) throw invalid('query must not be empty.');
    const scope = requireString('scope', args.scope ?? '');
    const types = optionalStrings('types', args.types);
    const fieldNames = optionalStrings('fields', args.fields);
    const summary = optionalBoolean('summary', args.summary);
    const caseSensitive = args.caseSensitive === undefined ? true : optionalBoolean('caseSensitive', args.caseSensitive);
    const wholeWord = optionalBoolean('wholeWord', args.wholeWord);
    const limit = integer('limit', args.limit, defaults.searchLimit, 1, defaults.maxLimit);
    const unknownTypes = types?.filter((type) => !Object.hasOwn(this.#schema.types, type)) ?? [];
    if (unknownTypes.length) {
      throw invalid(`Unknown type(s): ${unknownTypes.join(', ')}.`, { types: Object.keys(this.#schema.types) });
    }
    const start = resolveAddress(this.#model, scope, this.#schema);
    if (start.kind === 'valueField') {
      throw new ProjectError('wrong_kind', 'search scope must be a node, collection, or text field.',
        { address: scope, expected: ['node', 'collection', 'textField'], actual: start.kind });
    }
    const matches: Args[] = [];
    const groups = new Map<string, { address: string; count: number; firstLine: number }>();
    let fields = 0;
    for (const item of walkProject(this.#model, start, this.#schema)) {
      if (item.kind !== 'textField') continue;
      if (types && !types.includes(item.owner.type)) continue;
      if (fieldNames && !fieldNames.includes(item.fieldPath.join('/'))) continue;
      fields++;
      const text = item.text;
      for (const range of findAll(text, query, { caseSensitive, wholeWord })) {
        const { line, before, match, after } = excerpt(text, range, defaults.excerptChars);
        const group = groups.get(item.address);
        if (group) group.count++;
        else groups.set(item.address, { address: item.address, count: 1, firstLine: line });
        if (summary) continue;
        matches.push({ address: item.address, line, range: [range.from, range.to], before, match, after });
      }
    }
    const filters = { ...(types ? { types } : {}), ...(fieldNames ? { fields: fieldNames } : {}) };
    const coverage = { scope, ...(types || fieldNames ? { filters } : {}), fields };
    const pageQuery = { ...args, scope, limit };
    if (summary) {
      const all = [...groups.values()];
      const page = all.slice(offset, offset + limit);
      const totalMatches = all.reduce((sum, group) => sum + group.count, 0);
      return {
        revision: this.revision, groups: page, totalMatches, coverage,
        truncation: this.#page('search', pageQuery, offset, page.length, all.length, 'limit'),
      };
    }
    const page = matches.slice(offset, offset + limit);
    return {
      revision: this.revision, matches: page, coverage,
      truncation: this.#page('search', pageQuery, offset, page.length, matches.length, 'limit'),
    };
  }

  more(args: { cursor: string; limit?: number }): Args {
    const id = requireString('cursor', args.cursor);
    const state = this.#cursors.get(id);
    if (!state) {
      throw new ProjectError('invalid_cursor', 'Unknown or expired cursor.', { hint: 'Re-run the original query.' });
    }
    const query = { tool: state.tool, args: state.args };
    if (state.revision !== this.revision) {
      throw new ProjectError('stale_revision', 'The project changed since this cursor was issued.',
        { current: this.revision, query, hint: 'Re-run the original query.' });
    }
    const limit = args.limit === undefined ? undefined : integer('limit', args.limit, 1, 1, defaults.maxLimit);
    switch (state.tool) {
      case 'outline':
        return this.outline({ ...(state.args as Parameters<ProjectSession['outline']>[0]), ...(limit ? { limit } : {}) },
          state.offset);
      case 'search':
        return this.search({ ...(state.args as Parameters<ProjectSession['search']>[0]), ...(limit ? { limit } : {}) },
          state.offset);
      case 'read': {
        const read = state.args as { address: string; lines: { from: number; to: number } };
        const lines = limit ? { from: read.lines.from, to: read.lines.from + limit - 1 } : read.lines;
        return this.read({ address: read.address, lines });
      }
    }
  }

  describe(args: { type?: string } = {}): Args {
    const types = Object.keys(this.#schema.types);
    if (args.type === undefined) return { types };
    const type = requireString('type', args.type);
    if (!Object.hasOwn(this.#schema.types, type)) throw invalid(`Unknown type ${type}.`, { types });
    return {
      type,
      fields: Object.entries(typeFields(this.#schema, type)).map(([name, spec]) => describeField(name, spec)),
      slug: { pattern: '[a-z][a-z0-9]*(?:-[a-z0-9]+)*', maxLength: maxSegmentLength },
      address: { maxLength: maxAddressLength },
    };
  }

  #checkRevision(revision: unknown): void {
    if (revision === undefined || revision === this.revision) return;
    if (typeof revision === 'string' && revision.startsWith(`${this.#nonce}.`)) {
      throw new ProjectError('stale_revision', 'The project changed since that revision.', { current: this.revision });
    }
    throw new ProjectError('unsupported', 'Reading other revisions or history is not implemented yet.',
      { current: this.revision });
  }

  #cursor(tool: PagedTool, args: Args, offset: number): string {
    const id = `c${randomUUID().slice(0, 8)}`;
    this.#cursors.set(id, { tool, args, revision: this.revision, offset });
    if (this.#cursors.size > defaults.cursorCapacity) this.#cursors.delete(this.#cursors.keys().next().value!);
    return id;
  }

  #page(tool: PagedTool, args: Args, offset: number, returned: number, total: number, reason: 'limit'): Truncation {
    const end = offset + returned;
    const position = offset > 0 ? { offset } : {};
    if (end >= total) return { truncated: false, returned, total, ...position };
    const { revision: _, ...query } = args;
    return { truncated: true, reason, returned, total, ...position, next: this.#cursor(tool, query, end) };
  }

  #text(id: string, fieldPath: readonly string[], value: unknown, address: string): { text: string; location: TextStorage } {
    return textValue(this.#model, id, fieldPath, value, address);
  }

  #entry(value: Record<string, unknown>, type: NodeType, address: string, depth: number, ids: boolean): Args {
    const fields = typeFields(this.#schema, type);
    const id = String(value.$id);
    const childCount: Record<string, number> = {};
    const textChars: Record<string, number> = {};
    const shown: Record<string, string> = {};
    let title: string | undefined;
    let first: string | undefined;
    for (const [field, spec] of Object.entries(fields)) {
      const fieldValue = value[field];
      if (fieldValue === undefined) continue;
      if (spec.kind === 'collection') childCount[field] = (fieldValue as unknown[]).length;
      if (spec.kind !== 'text') continue;
      const { text, location } = this.#text(id, [field], fieldValue, child(address, field));
      textChars[field] = text.length;
      const whole = location.storage === 'inline' && !text.includes('\n') && text.length <= defaults.shortTextChars;
      if ((field === 'title' || field === 'name') && title === undefined) title = whole ? text : preview(text);
      else if (whole) shown[field] = text;
      else first ??= text;
    }
    const hasFields = Object.keys(shown).length > 0;
    return {
      address, type, ...(ids ? { $id: id } : {}), depth,
      ...(title !== undefined ? { title } : {}),
      ...(hasFields ? { fields: shown } : {}),
      ...(title === undefined && !hasFields && first !== undefined ? { preview: preview(first) } : {}),
      childCount, textChars,
    };
  }

  #summarize(
    container: Record<string, unknown>, fields: Readonly<Record<string, FieldSpec>>, id: string, address: string,
    fieldPath: readonly string[], output: Args, children: Args,
  ): void {
    for (const [field, spec] of Object.entries(fields)) {
      const value = container[field];
      if (value === undefined) continue;
      const fieldAddress = child(address, field);
      switch (spec.kind) {
        case 'text': {
          const { text, location } = this.#text(id, [...fieldPath, field], value, fieldAddress);
          output[field] = isShort(text) && location.storage === 'inline'
            ? text
            : { address: fieldAddress, ...format(location), lineCount: lines(text).length, preview: preview(text) };
          break;
        }
        case 'value':
          output[field] = value;
          break;
        case 'record': {
          const nested: Args = {};
          this.#summarize(value as Record<string, unknown>, spec.fields, id, fieldAddress, [...fieldPath, field], nested, children);
          output[field] = nested;
          break;
        }
        case 'node':
          children[field] = { address: fieldAddress, kind: 'node', type: spec.type };
          break;
        case 'collection':
          children[field] = { address: fieldAddress, kind: 'collection', type: spec.type, count: (value as unknown[]).length };
          break;
      }
    }
  }

  #annotations(ownerId: string, field?: string, text?: string): Args[] {
    // Schemas without an annotations collection have no annotations to report.
    const collection = this.#model.document.annotations;
    if (!Array.isArray(collection)) return [];
    const annotations = collection as Record<string, any>[];
    return annotations
      .filter((annotation) => annotation.target.$ref.nodeId === ownerId
        && (field === undefined || annotation.target.$ref.field === field))
      .map((annotation) => {
        const address = `annotations/${annotation.$slug}`;
        const range = annotation.range as { from: number; to: number } | null;
        const body = this.#text(annotation.$id, ['body'], annotation.body, `${address}/body`).text;
        return {
          address, field: annotation.target.$ref.field, range, resolved: annotation.resolved,
          touched: annotation.touched, bodyPreview: preview(body),
          ...(text !== undefined && range ? { lines: { from: lineOf(text, range.from), to: lineOf(text, range.to - 1) } } : {}),
        };
      });
  }
}
