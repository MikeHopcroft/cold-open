import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { serializeProject } from './serialize.ts';

const directory = dirname(fileURLToPath(import.meta.url));
const root = join(directory, 'fixture');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const segment = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const reserved = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|project|project-json)$/;

function record(value: unknown): asserts value is Record<string, unknown> {
  assert(value !== null && typeof value === 'object' && !Array.isArray(value));
}

function validSegment(value: unknown): asserts value is string {
  assert.equal(typeof value, 'string');
  assert(typeof value === 'string' && value.length <= 64 && segment.test(value) && !reserved.test(value),
    `Invalid logical address segment: ${String(value)}`);
}

function textFilePath(ownerId: string, fieldPath: string, filename: unknown): string {
  assert(uuid.test(ownerId), `Invalid owner identity: ${ownerId}`);
  const steps = fieldPath.split('/');
  steps.forEach(validSegment);
  const field = steps.pop();
  assert(field);
  assert(filename === `${field}.txt` || filename === `${field}.md`,
    `Expected ${field}.txt or ${field}.md at ${fieldPath}`);
  return ['files', ownerId.slice(0, 2), ownerId, ...steps, filename].join('/');
}

async function json(file: string): Promise<unknown> {
  return JSON.parse(await readFile(file, 'utf8'));
}

async function files(directory: string): Promise<string[]> {
  const result: string[] = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    assert(!entry.isSymbolicLink(), 'Fixture must not contain filesystem links.');
    const file = join(directory, entry.name);
    if (entry.isDirectory()) result.push(...await files(file));
    else {
      assert(entry.isFile());
      result.push(relative(root, file).split(sep).join('/'));
    }
  }
  return result.sort();
}

interface Evidence {
  readonly identities: Map<string, string>;
  readonly textFiles: Set<string>;
}

// The nearest enclosing node and the field path relative to it.
interface Owner {
  readonly id: string;
  readonly fieldPath: readonly string[];
}

async function hydrate(value: unknown, path: string, owner: Owner | null, evidence: Evidence): Promise<unknown> {
  if (typeof value === 'string') {
    assert(!value.includes('\r') && !/[\uD800-\uDFFF]/u.test(value), `Invalid stored text at ${path}`);
    return value;
  }
  if (Array.isArray(value)) {
    const names = new Set<string>();
    const result: unknown[] = [];
    for (const child of value) {
      record(child);
      validSegment(child.$slug);
      assert(!names.has(child.$slug), `Duplicate sibling slug at ${path}`);
      names.add(child.$slug);
      assert('$id' in child, 'Every collection member must be a named node.');
      result.push(await hydrate(child, `${path}/${child.$slug}`, null, evidence));
    }
    return result;
  }
  record(value);
  if ('$file' in value) {
    assert.deepEqual(Object.keys(value), ['$file']);
    assert(owner, `File reference without an owning node at ${path}`);
    const textPath = textFilePath(owner.id, owner.fieldPath.join('/'), value.$file);
    assert(!evidence.textFiles.has(textPath), 'Text files cannot have multiple owners.');
    evidence.textFiles.add(textPath);
    const file = resolve(root, ...textPath.split('/'));
    assert(relative(root, file) && !relative(root, file).startsWith('..'));
    const bytes = await readFile(file);
    const text = bytes.toString('utf8');
    assert.deepEqual(Buffer.from(text, 'utf8'), bytes, 'Text files must contain valid UTF-8.');
    assert(!text.includes('\r') && !/[\uD800-\uDFFF]/u.test(text), `Invalid text file ${path}`);
    return text;
  }
  assert(typeof value.$id === 'string' && uuid.test(value.$id), `Missing or invalid UUID at ${path}`);
  assert(!evidence.identities.has(value.$id), `Duplicate identity at ${path}`);
  evidence.identities.set(value.$id, path);
  const result: Record<string, unknown> = {};
  for (const [field, child] of Object.entries(value)) {
    if (field.startsWith('$')) {
      assert(['$format', '$id', '$slug'].includes(field), `Unexpected metadata ${field}`);
      continue;
    }
    validSegment(field);
    result[field] = await hydrate(child, path ? `${path}/${field}` : field,
      { id: value.$id, fieldPath: [field] }, evidence);
  }
  return result;
}

function mockupIdentity(value: unknown, identities: Map<string, string>): void {
  if (Array.isArray(value)) {
    value.forEach((child) => mockupIdentity(child, identities));
  } else if (value !== null && typeof value === 'object') {
    record(value);
    if ('$id' in value) {
      assert(typeof value.$id === 'string');
      const label = value.title ?? value.name ?? value.text ?? 'project-or-script';
      assert(typeof label === 'string');
      identities.set(value.$id, label);
    }
    Object.values(value).forEach((child) => mockupIdentity(child, identities));
  }
}

test('text files resolve from their owner identity and field path, not the logical address', () => {
  const scene = '25c96788-3df6-4aa7-a532-ccc5064303e8';
  const folder = `files/25/${scene}`;
  assert.equal(textFilePath(scene, 'text', 'text.txt'), `${folder}/text.txt`);
  assert.equal(textFilePath(scene, 'notes', 'notes.md'), `${folder}/notes.md`);
  const annotation = 'c53d45e3-6a8f-441d-bfcc-eddcf9f17342';
  assert.equal(textFilePath(annotation, 'source/text', 'text.txt'),
    `files/c5/${annotation}/source/text.txt`);
});

test('text references reject arbitrary paths, mismatched fields, unsupported extensions, and bad owners', () => {
  const owner = '25c96788-3df6-4aa7-a532-ccc5064303e8';
  for (const filename of [
    'text', 'text.json', 'text.TXT', 'notes.txt', '../text.txt', './text.txt',
    '/text.txt', 'C:\\text.txt', 'nested/text.txt', 'nested\\text.txt',
    'script/acts/act-i/text.txt', 'text%2etxt', null,
  ]) {
    assert.throws(() => textFilePath(owner, 'text', filename), /Expected text.txt or text.md/);
  }
  for (const id of ['', '..', 'not-a-uuid', owner.toUpperCase(), `${owner}/..`]) {
    assert.throws(() => textFilePath(id, 'text', 'text.txt'), /Invalid owner identity/);
  }
});

test('canonical fixture is lossless, uniquely addressed, and preserves every existing node identity', async () => {
  const project = await json(join(root, 'project.json'));
  record(project);
  assert.equal(project.$format, 'browser-git-authoring/2');
  const evidence: Evidence = { identities: new Map(), textFiles: new Set() };
  const hydrated = await hydrate(project, '', null, evidence);
  record(hydrated);
  record(hydrated.script);
  assert(Array.isArray(hydrated.script.acts));
  for (const act of hydrated.script.acts) {
    record(act);
    assert(Array.isArray(act.scenes));
    for (const scene of act.scenes) {
      record(scene);
      assert(Array.isArray(scene.beats));
      scene.beats = scene.beats.map((beat: unknown) => {
        record(beat);
        assert.deepEqual(Object.keys(beat), ['text']);
        return beat.text;
      });
    }
  }
  assert.deepEqual(hydrated, await json(join(directory, '..', 'earnest', 'project.json')));

  const original = new Map<string, string>();
  const current = new Map<string, string>();
  mockupIdentity(await json(join(directory, '..', 'earnest', 'mockups', 'structural-json', 'project.json')), original);
  mockupIdentity(project, current);
  assert.equal(current.size, 182);
  assert.deepEqual(current, original, 'IDs must remain associated with their original node content.');
  assert.equal(evidence.textFiles.size, 31);
  assert.deepEqual(await files(root), ['project.json', ...evidence.textFiles].sort());
});

test('structural JSON has deterministic formatting without reordering narrative arrays', async () => {
  const file = join(root, 'project.json');
  const bytes = await readFile(file, 'utf8');
  const project = await json(file);
  assert.equal(bytes, serializeProject(project));
  assert.equal(serializeProject(JSON.parse(serializeProject(project))), bytes);
});

test('compact file references preserve text escaping and leave other objects multiline', () => {
  const value = {
    text: { $file: 'text.txt' },
    notes: { $file: 'notes.md' },
    other: { $file: 'text.txt', extra: true },
    literal: '{\n  "$file": "text.txt"\n}\n"quoted"\\path',
  };
  const serialized = serializeProject(value);
  assert.deepEqual(JSON.parse(serialized), value);
  assert(serialized.includes('"text": { "$file": "text.txt" }'));
  assert(serialized.includes('"notes": { "$file": "notes.md" }'));
  assert(serialized.includes('"other": {\n    "$file": "text.txt",\n    "extra": true\n  }'));
});

test('fixture TypeScript shape and source text remain aligned', async () => {
  const source = await readFile(join(root, 'project.json'), 'utf8');
  const { spawnSync } = await import('node:child_process');
  const check = [
    await readFile(join(directory, 'schema.ts'), 'utf8'),
    `const fixture: Project = ${source};`,
  ].join('\n');
  const ts = join(directory, '..', '..', 'node_modules', 'typescript', 'bin', 'tsc');
  const { mkdtemp, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const temporary = await mkdtemp(join(tmpdir(), 'cold-open-fixture-check-'));
  try {
    const checkFile = join(temporary, 'check.ts');
    await writeFile(checkFile, check);
    const result = spawnSync(process.execPath, [
      ts, '--ignoreConfig', '--noEmit', '--strict', '--skipLibCheck',
      '--target', 'ES2023', checkFile,
    ], { encoding: 'utf8' });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, result.stdout + result.stderr);
  } finally {
    await rm(temporary, { recursive: true });
  }
});
