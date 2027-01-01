import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { memfs } from 'memfs';
import { fromFiles, isTextFilePath, loadProject, projectFiles, readProjectFiles, textFilePath } from './files.ts';
import type { ProjectFiles } from './files.ts';
import { deriveSlug, fieldsOf, freeSlug, parseAddress, ProjectError, resolveAddress, sameProject, textsWithin, textVersion, validateProject } from './project.ts';
import type { ProjectModel, ValidationIssue } from './project.ts';
import { cleanupWorkspace, createFixtureRepository } from '../tests/support/workspace.ts';

const fixture = fileURLToPath(new URL('../fixtures/earnest', import.meta.url));
const scene = 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage';
const sceneId = '25c96788-3df6-4aa7-a532-ccc5064303e8';

async function diskFiles(dir: string, base = dir): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  for (const entry of await fs.promises.readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) for (const [name, bytes] of await diskFiles(path, base)) files.set(name, bytes);
    else files.set(relative(base, path).split(sep).join('/'), await fs.promises.readFile(path));
  }
  return files;
}

function clone({ document, files }: ProjectFiles): { document: any; files: Map<string, string> } {
  return { document: structuredClone(document), files: new Map(files) };
}

/** What is wrong with a project's files, whether loading them or validating the result finds it. */
function issuesIn(files: ProjectFiles): readonly ValidationIssue[] {
  try {
    return validateProject(fromFiles(files));
  } catch (error) {
    assert(error instanceof ProjectError && error.code === 'schema_violation', String(error));
    return error.details.issues as ValidationIssue[];
  }
}

function rejectsWith(code: string, run: () => unknown): void {
  assert.throws(run, (error: unknown) => error instanceof ProjectError && error.code === code);
}

function annotation(path: string): Record<string, unknown> {
  return {
    $id: randomUUID(), $slug: 'note', body: 'Note.', resolved: false, range: null, touched: true,
    target: { $ref: { nodeId: sceneId, field: 'text', path } },
    source: { version: textVersion('x'), text: 'x', from: 0, to: 1 },
  };
}

test('slugs derive from whole words of the normalized title, never truncating or disambiguating', () => {
  assert.equal(deriveSlug('I.1 - Cucumber Sandwiches'), 'i-1-cucumber-sandwiches');
  assert.equal(deriveSlug('Crème Brûlée — à la Façon'), 'creme-brulee-a-la-facon');
  assert.equal(deriveSlug('Algernon prizes the expression of his piano playing over accuracy', 8),
    'algernon-prizes-the-expression-of-his-piano-playing');
  const long = `${'word '.repeat(20)}end`;
  assert.equal(deriveSlug(long), Array(13).fill('word').join('-'), 'the longest run of whole words within 64');
  for (const [source, derived] of [['1999', '1999'], ['Con', 'con'], ['— …', ''], ['x'.repeat(65), 'x'.repeat(65)]]) {
    assert.throws(() => deriveSlug(source!), (error: ProjectError) => error.code === 'invalid_slug' && error.details.derived === derived, source);
  }
});

test('a slug that is taken gets the first free number, within the length limit', () => {
  assert.equal(freeSlug('tea', ['cake']), 'tea');
  assert.equal(freeSlug('tea', ['tea', 'tea-3']), 'tea-2');
  assert.equal(freeSlug('tea', new Set(['tea', 'tea-2', 'tea-3'])), 'tea-4');
  const long = 'x'.repeat(64);
  assert.equal(freeSlug(long, [long]), `${'x'.repeat(62)}-2`);
  const cut = `${'x'.repeat(61)}-yz`;
  assert.equal(freeSlug(cut, [cut]), `${'x'.repeat(61)}-2`, 'no double hyphen where it is cut');
  assert.equal(freeSlug('1999', ['1999']), 'item-2', 'not a valid slug, even with a number');
});

test('text files resolve from their owner identity and field path, not the logical address', () => {
  const folder = `files/25/${sceneId}`;
  assert.equal(textFilePath(sceneId, ['text'], 'text.txt'), `${folder}/text.txt`);
  assert.equal(textFilePath(sceneId, ['notes'], 'notes.md'), `${folder}/notes.md`);
  const annotation = 'c53d45e3-6a8f-441d-bfcc-eddcf9f17342';
  assert.equal(textFilePath(annotation, ['source', 'text'], 'text.txt'),
    `files/c5/${annotation}/source/text.txt`);
  for (const path of [`${folder}/text.txt`, `files/c5/${annotation}/source/text.txt`]) assert(isTextFilePath(path), path);
});

test('text references reject arbitrary paths, mismatched fields, unsupported extensions, and bad owners', () => {
  for (const filename of [
    'text', 'text.json', 'text.TXT', 'notes.txt', '../text.txt', './text.txt',
    '/text.txt', 'C:\\text.txt', 'nested/text.txt', 'nested\\text.txt',
    'script/acts/act-i/text.txt', 'text%2etxt', null,
  ]) {
    assert.throws(() => textFilePath(sceneId, ['text'], filename), /Expected text.txt or text.md/);
  }
  for (const id of ['', '..', 'not-a-uuid', sceneId.toUpperCase(), `${sceneId}/..`]) {
    assert.throws(() => textFilePath(id, ['text'], 'text.txt'), /Invalid owner identity/);
  }
});

test('the fixture loads, validates, and serializes back to identical files', async () => {
  const model = await loadProject(fs.promises, fixture);
  assert.deepEqual(validateProject(model), []);
  assert.equal(model.texts.size, 223);
  const written = projectFiles(model);
  const original = await diskFiles(fixture);
  assert.deepEqual([...written.keys()].sort(), [...original.keys()].sort());
  for (const [path, content] of written) assert.deepEqual(Buffer.from(content, 'utf8'), original.get(path), path);
});

test('a memory workspace repository loads and validates, ignoring .git', async () => {
  const { fs: memory } = memfs();
  const temporaryRoot = join(tmpdir(), `cold-open-memory-${randomUUID()}`);
  await memory.promises.mkdir(temporaryRoot, { recursive: true });
  const { workspace } = await createFixtureRepository({ fs: memory, temporaryRoot });
  const model = await loadProject(memory.promises, workspace.repositoryDirectory);
  assert.deepEqual(validateProject(model), []);
  await cleanupWorkspace(workspace);
});

test('loading rejects unexpected entries, links, invalid UTF-8, and invalid JSON', async () => {
  const { fs: memory } = memfs();
  const base = join(tmpdir(), `cold-open-load-${randomUUID()}`);
  const valid = await fs.promises.readFile(join(fixture, 'project.json'));
  const cases: [string, (dir: string) => Promise<void>, RegExp][] = [
    ['extra', (dir) => memory.promises.writeFile(join(dir, 'notes.txt'), 'x'), /Unexpected project entries: notes.txt/],
    ['link', async (dir) => {
      await memory.promises.mkdir(join(dir, 'files'));
      await memory.promises.symlink(join(dir, 'project.json'), join(dir, 'files', 'link'));
    }, /regular files or directories/],
    ['utf8', async (dir) => {
      await memory.promises.mkdir(join(dir, 'files'));
      await memory.promises.writeFile(join(dir, 'files', 'bad.txt'), Uint8Array.of(0xc3, 0x28));
    }, /Invalid UTF-8 in files\/bad.txt/],
    ['json', (dir) => memory.promises.writeFile(join(dir, 'project.json'), '{'), /not valid JSON/],
  ];
  for (const [name, arrange, message] of cases) {
    const dir = join(base, name);
    await memory.promises.mkdir(dir, { recursive: true });
    await memory.promises.writeFile(join(dir, 'project.json'), valid);
    await arrange(dir);
    await assert.rejects(loadProject(memory.promises, dir), (error: unknown) =>
      error instanceof ProjectError && error.code === 'schema_violation' && message.test(error.message), name);
  }
});

test('addresses resolve to nodes, collections, text fields, and value fields', async () => {
  const model = await loadProject(fs.promises, fixture);
  const root = resolveAddress(model, '');
  assert.equal(root.kind, 'node');
  assert.equal(root.kind === 'node' && root.type, 'play');
  const act = resolveAddress(model, 'script/acts/act-i');
  assert.deepEqual([act.kind, act.kind === 'node' && act.type], ['node', 'act']);
  const scenes = resolveAddress(model, 'script/acts/act-i/scenes');
  assert.deepEqual([scenes.kind, scenes.kind === 'collection' && scenes.items.length], ['collection', 10]);

  const text = resolveAddress(model, `${scene}/text`);
  assert(text.kind === 'textField');
  assert.equal(text.owner.id, sceneId);
  assert.equal(text.textId, `${sceneId}/text`);
  assert.equal(text.text.split('\n')[11], 'I didn’t think it polite to listen, sir.');

  const title = resolveAddress(model, `${scene}/title`);
  assert(title.kind === 'textField');
  assert.deepEqual([title.text, title.textId], ['I.1 - Cucumber Sandwiches and Marriage', `${sceneId}/title`]);

  const beat = resolveAddress(model, `${scene}/beats/algernon-prizes-the-expression-of-his-piano-playing/text`);
  assert(beat.kind === 'textField');
  assert.equal(beat.owner.type, 'beat');
  assert.deepEqual(resolveAddress(model, 'transcript').kind, 'collection');
});

test('addresses reject invalid syntax, over-limit lengths, and missing targets', async () => {
  const model = await loadProject(fs.promises, fixture);
  for (const address of ['/script', 'script/', 'script//acts', 'Script', '../script', 'script/acts/con', '@label']) {
    rejectsWith('invalid_address', () => parseAddress(address));
  }
  rejectsWith('path_too_long', () => parseAddress(`script/${'a'.repeat(65)}`));
  rejectsWith('path_too_long', () => parseAddress(Array.from({ length: 5 }, () => 'a'.repeat(60)).join('/')));
  for (const address of ['script/acts/act-iv', 'script/nope', `${scene}/text/more`, 'treatment',
    'script/constructor', 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/tostring']) {
    rejectsWith('not_found', () => resolveAddress(model, address));
  }
});

test('validation accepts an annotation on scene text but not on another annotation', async () => {
  const model = clone(await readProjectFiles(fs.promises, fixture));
  model.document.annotations.push(annotation(`${scene}/text`));
  assert.deepEqual(issuesIn(model), []);
  model.document.annotations[0].target.$ref.path = 'annotations/other/body';
  assert.deepEqual(issuesIn(model).map((issue) => [issue.rule, issue.address]),
    [['type', 'annotations/note/target']]);
});

test('validation checks annotation ranges, versions, and targets against the text', async () => {
  const base = await readProjectFiles(fs.promises, fixture);
  const attached = (model: ReturnType<typeof clone>) => {
    const note = annotation(`${scene}/text`) as any;
    Object.assign(note, { range: { from: 313, to: 353 }, touched: false });
    model.document.annotations.push(note);
    return note;
  };
  const valid = clone(base);
  attached(valid);
  assert.deepEqual(issuesIn(valid), []);
  const cases: [string, (note: any, model: ReturnType<typeof clone>) => void, string][] = [
    ['annotation-version', (note) => { note.source.version = textVersion('y'); }, 'annotations/note/source/version'],
    ['annotation-range', (note) => { note.source.to = 2; }, 'annotations/note/source'],
    ['annotation-range', (note) => { note.range = { from: 2000, to: 9999 }; }, 'annotations/note/range'],
    ...[{ from: 1, to: 3 }, { from: 0, to: 1 }].map((range): [string, (note: any, model: ReturnType<typeof clone>) => void, string] =>
      ['annotation-range', (note, model) => { model.files.set(`files/25/${sceneId}/text.txt`, '🎭 tea'); note.range = range; }, 'annotations/note/range']),
    ['annotation-target', (note) => { note.target.$ref.nodeId = randomUUID(); }, 'annotations/note/target'],
    ['annotation-target', (note) => { note.target.$ref.field = 'beats'; }, 'annotations/note/target'],
    ['annotation-target', (note, model) => {
      const other = annotation(`${scene}/text`) as any;
      other.$slug = 'other';
      model.document.annotations.push(other);
      note.target.$ref.nodeId = other.$id;
      note.target.$ref.field = 'body';
    }, 'annotations/note/target'],
    ['annotation-detached', (note) => { note.range = null; }, 'annotations/note/touched'],
  ];
  for (const [rule, mutate, address] of cases) {
    const model = clone(base);
    mutate(attached(model), model);
    const issues = issuesIn(model);
    assert(issues.some((issue) => issue.rule === rule && issue.address === address), `${rule}: ${JSON.stringify(issues)}`);
  }
});

test('validation reports each broken rule with the offending address', async () => {
  const base = await readProjectFiles(fs.promises, fixture);
  const at = (document: any) => document.script.acts[0].scenes[0];
  const textFile = `files/25/${sceneId}/text.txt`;
  const cases: [string, (model: ReturnType<typeof clone>) => void, string][] = [
    ['format', (m) => { m.document.$format = 'browser-git-authoring/1'; }, ''],
    ['identity', (m) => { at(m.document).$id = 'not-a-uuid'; }, scene],
    ['duplicate-identity', (m) => { at(m.document).beats[1].$id = at(m.document).beats[0].$id; },
      `${scene}/beats/while-preparing-for-lady-bracknell-s-tea-algernon-questions`],
    ['slug', (m) => { at(m.document).beats[0].$slug = 'con'; }, `${scene}/beats`],
    ['duplicate-slug', (m) => { at(m.document).beats[1].$slug = at(m.document).beats[0].$slug; },
      `${scene}/beats/algernon-prizes-the-expression-of-his-piano-playing`],
    ['unknown-field', (m) => { m.document.annotations.push({ ...annotation(`${scene}/text`), mood: 'x' }); }, 'annotations/note/mood'],
    ['missing-field', (m) => { const { body: _, ...note } = annotation(`${scene}/text`); m.document.annotations.push(note); }, 'annotations/note/body'],
    ['metadata', (m) => { m.document.annotations.push({ ...annotation(`${scene}/text`), $type: 'note' }); }, 'annotations/note'],
    ['type', (m) => { m.document.annotations = 'x'; }, 'annotations'],
    ['field-name', (m) => { at(m.document).Notes = 'x'; }, `${scene}/Notes`],
    ['field-name', (m) => { at(m.document).con = 'x'; }, `${scene}/con`],
    ['node-type', (m) => { at(m.document).$type = 'Scene'; }, scene],
    ['node-type', (m) => { at(m.document).$type = 'annotation'; }, scene],
    ...[null, {}, { a: 1 }].map((value): [string, (model: ReturnType<typeof clone>) => void, string] =>
      ['type', (m) => { at(m.document).mood = value; }, `${scene}/mood`]),
    ...[['grim'], [1], [[]], [at({ script: { acts: [{ scenes: [{}] }] } }), 'grim']].map((value): [string, (model: ReturnType<typeof clone>) => void, string] =>
      ['type', (m) => { at(m.document).mood = value; }, `${scene}/mood`]),
    ['metadata', (m) => { at(m.document).$extra = true; }, scene],
    ['file-reference', (m) => { at(m.document).text = { $file: 'notes.txt' }; }, `${scene}/text`],
    ['missing-file', (m) => { m.files.delete(textFile); }, `${scene}/text`],
    ['orphan-file', (m) => { m.files.set(`files/00/${randomUUID()}/text.txt`, 'x'); }, ''],
    ['text', (m) => { m.files.set(textFile, 'a\r\nb'); }, `${scene}/text`],
    ['text', (m) => { m.files.set(textFile, 'a\0b'); }, `${scene}/text`],
  ];
  for (const [rule, mutate, address] of cases) {
    const model = clone(base);
    mutate(model);
    const issues = issuesIn(model);
    assert(issues.some((issue) => issue.rule === rule && issue.address === address),
      `${rule}: ${JSON.stringify(issues)}`);
  }
});

test('any node can have any fields, or none, and comes back from files as it was', async () => {
  const files = clone(await readProjectFiles(fs.promises, fixture));
  const [first] = files.document.script.acts[0].scenes;
  const folder = { $id: randomUUID(), $slug: 'research' };
  Object.assign(first, { mood: 'Arch', priority: 2.5, done: false, constructor: 'x', annotations: [{ ...folder, $id: randomUUID() }], research: [folder] });
  delete first.beats;
  delete first.$type;
  files.document.research = [{ ...folder, $id: randomUUID(), children: [{ $id: randomUUID(), $slug: 'notes', $type: 'note', text: 'Two\nlines' }] }];
  const model = fromFiles(files);
  assert.deepEqual(validateProject(model), []);
  const notes = resolveAddress(model, 'research/research/children/notes/text');
  assert(notes.kind === 'textField' && notes.text === 'Two\nlines' && notes.owner.type === 'note');
  const kinds = ['mood', 'priority', 'annotations', 'constructor'].map((field) => resolveAddress(model, `${scene}/${field}`).kind);
  assert.deepEqual(kinds, ['textField', 'valueField', 'collection', 'textField']);
  const written = projectFiles(model);
  assert(sameProject(model, fromFiles({ document: JSON.parse(written.get('project.json')!), files: new Map([...written].filter(([path]) => path !== 'project.json')) })));
});

test('a node\'s fields come in the order of its guide, and then by name', () => {
  const text = { $text: 'x' };
  const fields = { mood: text, beats: [], title: text, age: 1, text };
  assert.deepEqual(Object.keys(fieldsOf({ $type: 'scene', ...fields })), ['title', 'text', 'beats', 'age', 'mood']);
  for (const type of [{}, { $type: 'poem' }, { $type: 'constructor' }]) {
    assert.deepEqual(Object.keys(fieldsOf({ ...type, ...fields })), ['age', 'beats', 'mood', 'text', 'title']);
  }
});

test('text IDs come from the node and field, so that two copies of a project have the same ones', async () => {
  const [one, two] = [await loadProject(fs.promises, fixture), await loadProject(fs.promises, fixture)];
  assert.deepEqual(one, two);
  assert.equal(textsWithin(one.document).size, one.texts.size, 'each text belongs to one field');
  assert(one.texts.has(`${sceneId}/title`));
});

test('validation reports texts that are missing, shared, or unused', async () => {
  const base = await loadProject(fs.promises, fixture);
  const cases: [string, (model: { document: any; texts: Map<string, string> }) => void, string][] = [
    ['missing-text', (m) => { m.texts.delete(`${sceneId}/text`); }, `${scene}/text`],
    ['duplicate-text', (m) => { const [at] = m.document.script.acts[0].scenes; at.text = { ...at.title }; }, `${scene}/text`],
    ['orphan-text', (m) => { m.texts.set('unused', 'x'); }, ''],
    ['type', (m) => { m.document.script.acts[0].scenes[0].title = 'A plain string'; }, `${scene}/title`],
  ];
  for (const [rule, mutate, address] of cases) {
    const model = { document: structuredClone(base.document), texts: new Map(base.texts) } satisfies ProjectModel;
    mutate(model);
    assert(validateProject(model).some((issue) => issue.rule === rule && issue.address === address), rule);
  }
});

test('files cannot name text IDs', async () => {
  const files = clone(await readProjectFiles(fs.promises, fixture));
  const [at] = files.document.script.acts[0].scenes;
  at.title = { $text: `${sceneId}/text` };
  assert.deepEqual(issuesIn(files).map(({ rule, address }) => [rule, address]), [['duplicate-text', `${scene}/text`]]);
});

test('a text is written to a file when it is long or has line breaks, and in place when it is not', async () => {
  const base = await loadProject(fs.promises, fixture);
  const path = `files/25/${sceneId}/title.txt`;
  const written = (title: string) => {
    const files = projectFiles({ ...base, texts: new Map(base.texts).set(`${sceneId}/title`, title) });
    return [JSON.parse(files.get('project.json')!).script.acts[0].scenes[0].title, files.get(path)];
  };
  assert.deepEqual(written('x'.repeat(200)), ['x'.repeat(200), undefined]);
  assert.deepEqual(written('x'.repeat(201)), [{ $file: 'title.txt' }, 'x'.repeat(201)]);
  assert.deepEqual(written('Two\nlines'), [{ $file: 'title.txt' }, 'Two\nlines']);
});
