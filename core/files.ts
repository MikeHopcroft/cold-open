import type { ProjectFilesystem } from './fs.ts';
import { join } from './paths.ts';
import { isRecord } from './guides.ts';
import type { FieldSpec, NodeType, TypeFields } from './guides.ts';
import { fieldsOf, isSegment, ProjectError, schemaError, typeIn, typeOf, validateProject } from './project.ts';
import type { ProjectModel, ValidationIssue } from './project.ts';
import { serializeProject } from './serialize.ts';

/**
 * Projects as files: project.json, with short texts in place and longer ones in
 * files/. This is how projects are imported, exported, and kept in Git. Text IDs
 * are not written. Loading makes them from the node's $id and the field, so that
 * two copies of a project have the same ones and can be merged.
 */

export interface ProjectFiles {
  /** Parsed `project.json`, including `{ "$file": ... }` references. */
  readonly document: Record<string, unknown>;
  /** Text files by path relative to the project, e.g. `files/25/<id>/text.txt`. */
  readonly files: ReadonlyMap<string, string>;
}

export type ProjectReader = Pick<ProjectFilesystem['promises'], 'lstat' | 'readdir' | 'readFile'>;

/** Longer texts, and those with line breaks, get a file. */
const inlineLimit = 200;
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const topLevelEntries = new Set(['project.json', 'files', '.git']);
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

/** Reads a project's files without checking what they say. */
export async function readProjectFiles(fs: ProjectReader, dir: string): Promise<ProjectFiles> {
  const entries = await names(fs, dir);
  const unexpected = entries.filter((name) => !topLevelEntries.has(name));
  if (unexpected.length) {
    throw new ProjectError('schema_violation', `Unexpected project entries: ${unexpected.join(', ')}`,
      { entries: unexpected });
  }
  const files = new Map<string, string>();
  if (entries.includes('files')) await readTextFiles(fs, dir, 'files', files);
  return { document: parseDocument(await readText(fs, join(dir, 'project.json'), 'project.json')), files };
}

export function parseDocument(json: string): Record<string, unknown> {
  let document: unknown;
  try {
    document = JSON.parse(json);
  } catch (cause) {
    if (cause instanceof SyntaxError) throw new ProjectError('schema_violation', 'project.json is not valid JSON');
    throw cause;
  }
  if (!isRecord(document)) throw new ProjectError('schema_violation', 'project.json must contain an object');
  return document;
}

/** Paths and contents of the files that hold a project. */
export function fileContents({ document, files }: ProjectFiles): Map<string, string> {
  return new Map([['project.json', serializeProject(document)], ...files]);
}

export function textFilePath(ownerId: string, fieldPath: readonly string[], filename: unknown): string {
  if (!uuidPattern.test(ownerId)) {
    throw new ProjectError('schema_violation', `Invalid owner identity: ${ownerId}`);
  }
  const steps = [...fieldPath];
  const field = steps.pop();
  if (!field || !fieldPath.every(isSegment) || (filename !== `${field}.txt` && filename !== `${field}.md`)) {
    throw new ProjectError('schema_violation', `Expected ${field}.txt or ${field}.md at ${fieldPath.join('/')}`);
  }
  return ['files', ownerId.slice(0, 2), ownerId, ...steps, filename].join('/');
}

/** True exactly when `path` is a path that textFilePath can produce. */
export function isTextFilePath(path: string): boolean {
  const [root, shard, id, ...rest] = path.split('/');
  const filename = /^(.+)\.(?:txt|md)$/.exec(rest.pop() ?? '');
  return root === 'files' && id !== undefined && uuidPattern.test(id) && shard === id.slice(0, 2)
    && filename !== null && [...rest, filename[1]!].every(isSegment);
}

interface TextField {
  readonly value: unknown;
  /** The nearest node that holds it, and the path of the field in that node. */
  readonly owner: string;
  readonly path: readonly string[];
  readonly address: string;
  readonly spec: Extract<FieldSpec, { kind: 'text' }>;
}

/** A copy of a document with every text field changed. Whatever is not valid is left for validation to report. */
function mapTexts(document: Record<string, unknown>, change: (field: TextField) => unknown): Record<string, unknown> {
  const copy = structuredClone(document);
  const visitNode = (node: Record<string, unknown>, type: NodeType | undefined, address: string) =>
    visit(node, fieldsOf(node, type), String(node.$id), [], address);
  const visit = (container: Record<string, unknown>, fields: TypeFields, owner: string, path: readonly string[], address: string) => {
    for (const [name, spec] of Object.entries(fields)) {
      const value = Object.hasOwn(container, name) ? container[name] : undefined;
      if (value === undefined) continue;
      const at = address ? `${address}/${name}` : name;
      if (spec.kind === 'text') container[name] = change({ value, owner, path: [...path, name], address: at, spec });
      else if (spec.kind === 'record' && isRecord(value)) visit(value, spec.fields, owner, [...path, name], at);
      else if (spec.kind === 'node' && isRecord(value)) visitNode(value, spec.type, at);
      else if (spec.kind === 'collection' && Array.isArray(value)) {
        for (const member of value) if (isRecord(member)) visitNode(member, typeIn(spec, member), `${at}/${String(member.$slug)}`);
      }
    }
  };
  visitNode(copy, typeOf(copy), '');
  return copy;
}

/** The model of a project's files. Checks the references to text files; the caller validates the rest. */
export function fromFiles({ document, files }: ProjectFiles): ProjectModel {
  const texts = new Map<string, string>();
  const issues: ValidationIssue[] = [];
  const used = new Set<string>();
  const converted = mapTexts(document, ({ value, owner, path, address }) => {
    let text = value;
    if (isRecord(value) && '$file' in value && Object.keys(value).length === 1) {
      try {
        const file = textFilePath(owner, path, value.$file);
        used.add(file);
        text = files.get(file);
        if (text === undefined) issues.push({ address, rule: 'missing-file', message: `Missing text file ${file}` });
      } catch (cause) {
        issues.push({ address, rule: 'file-reference', message: (cause as Error).message });
      }
    }
    if (typeof text !== 'string') return value;
    const id = `${owner}/${path.join('/')}`;
    texts.set(id, text);
    return { $text: id };
  });
  for (const path of files.keys()) {
    if (!used.has(path)) issues.push({ address: '', rule: 'orphan-file', message: `Unreferenced text file ${path}` });
  }
  const model = { document: converted, texts };
  // A file is also unreferenced if whatever refers to it is broken, so report that first.
  if (issues.length) throw schemaError([...validateProject(model).filter((other) => !issues.some(({ address }) => address === other.address)), ...issues]);
  return model;
}

export function toFiles(model: ProjectModel): ProjectFiles {
  const files = new Map<string, string>();
  const document = mapTexts(model.document, ({ value, owner, path, spec }) => {
    const text = model.texts.get((value as { $text: string }).$text)!;
    if (!text.includes('\n') && text.length <= inlineLimit) return text;
    const filename = `${path.at(-1)}.${spec.format ?? 'txt'}`;
    files.set(textFilePath(owner, path, filename), text);
    return { $file: filename };
  });
  return { document, files };
}

/** Reads a project from a folder without validating it, except that its text files must match. */
export async function loadProject(fs: ProjectReader, dir: string): Promise<ProjectModel> {
  return fromFiles(await readProjectFiles(fs, dir));
}

/** Paths and contents of the files that represent the model. */
export function projectFiles(model: ProjectModel): Map<string, string> {
  return fileContents(toFiles(model));
}
