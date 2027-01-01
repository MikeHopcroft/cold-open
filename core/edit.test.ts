import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { memfs } from 'memfs';
import { applyBatch, restoreNode } from './edit.ts';
import { openRepository } from './git-storage.ts';
import { ProjectSession } from './session.ts';
import type { JournalFilesystem } from './journal.ts';
import { fileContents, loadProject, readProjectFiles } from './files.ts';
import { diffFiles } from './journal.ts';
import { ProjectError, projectFormat, resolveAddress, sameProject, walkProject } from './project.ts';
import type { ProjectModel } from './project.ts';
import { cleanupWorkspace, createFixtureRepository } from '../tests/support/workspace.ts';
import type { WorkspaceFilesystem } from '../tests/support/workspace.ts';

const scene = 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage';
const sceneFile = ['files', '25', '25c96788-3df6-4aa7-a532-ccc5064303e8', 'text.txt'];
const polite = 'I didn’t think it polite to listen, sir.';

async function workspace(t: TestContext, backend: 'disk' | 'memory' = 'memory') {
  const filesystem = (backend === 'disk' ? fs : memfs().fs) as unknown as WorkspaceFilesystem;
  const temporaryRoot = backend === 'disk' ? tmpdir() : join(tmpdir(), `cold-open-edit-${randomUUID()}`);
  if (backend === 'memory') await filesystem.promises.mkdir(temporaryRoot, { recursive: true });
  const { workspace } = await createFixtureRepository({ fs: filesystem, temporaryRoot });
  t.diagnostic(`${backend} workspace: ${workspace.directory}`);
  const dir = workspace.repositoryDirectory;
  const journal = backend === 'memory' ? { unlinkBeforeReplace: true } : {};
  const open = (options: object = {}) =>
    openRepository(filesystem, dir, { journal: { ...journal, ...options } });
  const sceneText = () => filesystem.promises.readFile(join(dir, ...sceneFile), 'utf8');
  const contents = async () => fileContents(await readProjectFiles(filesystem.promises, dir));
  let last = await contents();
  /** The files written or deleted since this was last called. */
  const changedFiles = async () => {
    const now = await contents();
    const changes = diffFiles(last, now);
    last = now;
    return changes.map((change) => ('delete' in change ? `deleted ${change.path}` : change.path));
  };
  return { fs: filesystem, dir, open, sceneText, changedFiles, cleanup: () => cleanupWorkspace(workspace) };
}

async function rejectsWith(code: string, run: () => Promise<unknown>, details: Record<string, unknown> = {}) {
  await assert.rejects(run, (error: unknown) => {
    assert(error instanceof ProjectError, String(error));
    assert.equal(error.code, code, error.message);
    for (const [key, value] of Object.entries(details)) assert.deepEqual(error.details[key], value, key);
    return true;
  });
}

for (const backend of ['disk', 'memory'] as const) {
  test(`${backend}: replaceText edits a scene file, advances the revision, and survives reopening`, async (t) => {
    const { fs: filesystem, dir, open, sceneText, changedFiles, cleanup } = await workspace(t, backend);
    const session = await open();
    const before = session.revision;
    const result: any = await session.edit({
      revision: before,
      operations: [{ op: 'replaceText', field: `${scene}/text`, find: polite, replace: polite.replace('polite', 'proper') }],
    });
    assert.notEqual(result.revision, before);
    assert.equal(result.revision, session.revision);
    const [change] = result.changes;
    assert.deepEqual({ ...change, diff: undefined, words: undefined },
      { kind: 'textEdited', $id: '25c96788-3df6-4aa7-a532-ccc5064303e8', address: `${scene}/text`,
        diff: undefined, words: undefined });
    assert.deepEqual(change.words.map(({ removed, added }: any) => [removed, added]), [['polite', 'proper']]);
    assert.match(change.diff, /^-I didn’t think it polite to listen, sir\.$/m);
    assert.match(change.diff, /^\+I didn’t think it proper to listen, sir\.$/m);
    assert.deepEqual(await changedFiles(), [sceneFile.join('/')]);
    assert.equal(result.notes, undefined, 'empty notes are omitted');
    assert.match(await sceneText(), /I didn’t think it proper to listen, sir\./);
    const reread: any = session.read({ address: `${scene}/text`, lines: { from: 12, to: 12 } });
    assert.deepEqual(reread.lines, [[12, 'I didn’t think it proper to listen, sir.']]);
    const reopened = await ProjectSession.open(filesystem.promises, dir);
    assert.equal((reopened.search({ query: 'think it proper' }) as any).matches.length, 1);
    await cleanup();
  });
}

test('stale revisions and cursors are rejected after an edit', async (t) => {
  const { open, cleanup } = await workspace(t);
  const session = await open();
  const base = session.revision;
  const cursor = (session.search({ query: 'sir.', scope: `${scene}/text`, limit: 1 }) as any).truncation.next;
  await session.edit({ revision: base, operations: [{ op: 'retitle', node: scene, title: 'I.1 - Cucumber Sandwiches' }] });
  await rejectsWith('stale_revision', () => session.edit({
    revision: base, operations: [{ op: 'retitle', node: scene, title: 'Again' }],
  }), { current: session.revision });
  assert.throws(() => session.more({ cursor }), (error: unknown) => error instanceof ProjectError && error.code === 'stale_revision');
  assert.throws(() => session.read({ address: scene, revision: base }),
    (error: unknown) => error instanceof ProjectError && error.code === 'stale_revision');
  await cleanup();
});

test('replaceText matches typed quotes, reports notes, and rejects missing or ambiguous matches', async (t) => {
  const { open, sceneText, cleanup } = await workspace(t);
  const session = await open();
  const original = await sceneText();
  await rejectsWith('ambiguous_match', () => session.edit({
    revision: session.revision, operations: [{ op: 'replaceText', field: `${scene}/text`, find: 'sir.', replace: 'sir!' }],
  }), { operation: 0, found: 6 });
  await rejectsWith('no_match', () => session.edit({
    revision: session.revision, operations: [{ op: 'replaceText', field: `${scene}/text`, find: 'not in the scene', replace: 'x' }],
  }), { operation: 0 });
  assert.equal(await sceneText(), original);

  const result: any = await session.edit({
    revision: session.revision,
    operations: [{ op: 'replaceText', field: `${scene}/text`, find: "I didn't think it polite", replace: "I didn't think it proper" }],
  });
  assert.match(await sceneText(), /I didn’t think it proper to listen/, 'the unchanged words keep their curly quote');
  assert.deepEqual(result.notes, [
    'Operation 0: unchanged words kept the field\'s original form (such as quotes, spacing, or line breaks); only the changed words were inserted as typed.',
  ]);
  const typed: any = await session.edit({
    revision: session.revision,
    operations: [{ op: 'replaceText', field: `${scene}/text`, find: 'I don’t play', replace: "I don't play" }],
  });
  assert.match(await sceneText(), /I don't play accurately/, 'a deliberate typography change is applied');
  assert.deepEqual(typed.notes, [
    'Operation 0: the replacement uses straight quotes where the matched text uses curly ones; it was inserted as given.',
  ]);
  const all: any = await session.edit({
    revision: session.revision,
    operations: [{ op: 'replaceText', field: `${scene}/text`, find: 'sir.', replace: 'sir!', expectedCount: 6 }],
  });
  assert.equal(all.changes.length, 1);
  assert.equal((await sceneText()).match(/sir!/g)?.length, 6);
  await cleanup();
});

test('replaceText keeps original line breaks in unchanged words and limits matching to lines', async (t) => {
  const { open, cleanup } = await workspace(t);
  const session = await open();
  const scene5 = 'script/acts/act-i/scenes/i-5-an-engagement-overruled/text';
  const kiss: any = await session.edit({
    revision: session.revision,
    operations: [{ op: 'replaceText', field: scene5, find: 'She and Jack blow kisses', replace: 'She and Jack blow a kiss' }],
  });
  assert.deepEqual((session.read({ address: scene5, lines: { from: 30, to: 31 } }) as any).lines.map(([, line]: any) => line)
    .join('\n').match(/She and Jack\nblow a kiss/)?.length, 1);
  assert.equal(kiss.notes.length, 1);
  assert.match(kiss.notes[0], /original form/);

  const sir = `${scene}/text`;
  await rejectsWith('ambiguous_match', () => session.edit({
    revision: session.revision,
    operations: [{ op: 'replaceText', field: sir, find: 'sir.', replace: 'sir!', lines: { from: 12, to: 27 } }],
  }), { found: 3 });
  await rejectsWith('invalid_argument', () => session.edit({
    revision: session.revision,
    operations: [{ op: 'replaceText', field: sir, find: 'sir.', replace: 'sir!', lines: { from: 80, to: 90 } }],
  }), { lineCount: 73 });
  await session.edit({
    revision: session.revision,
    operations: [{ op: 'replaceText', field: sir, find: 'sir.', replace: 'sir!', lines: { from: 20, to: 20 } }],
  });
  const lines = (session.read({ address: sir, lines: { from: 12, to: 20 } }) as any).lines;
  assert.deepEqual([lines[0][1], lines[8][1]], ['I didn’t think it polite to listen, sir.', 'Yes, sir!']);
  await cleanup();
});

test('a batch applies operations in order and is all or nothing', async (t) => {
  const { fs: filesystem, dir, open, sceneText, cleanup } = await workspace(t);
  const session = await open();
  const original = await sceneText();
  const revision = session.revision;
  await rejectsWith('no_match', () => session.edit({
    revision,
    operations: [
      { op: 'replaceText', field: `${scene}/text`, find: polite, replace: 'Changed.' },
      { op: 'replaceText', field: `${scene}/text`, find: 'missing', replace: 'x' },
    ],
  }), { operation: 1 });
  assert.equal(await sceneText(), original);
  assert.equal(session.revision, revision);

  await session.edit({
    revision,
    operations: [
      { op: 'replaceText', field: `${scene}/text`, find: polite, replace: 'First edit.' },
      { op: 'replaceText', field: `${scene}/text`, find: 'First edit.', replace: 'Second edit.' },
      { op: 'retitle', node: scene, title: 'I.1 - Retitled' },
    ],
  });
  assert.match(await sceneText(), /Second edit\./);
  const project = JSON.parse(await filesystem.promises.readFile(join(dir, 'project.json'), 'utf8'));
  assert.equal(project.script.acts[0].scenes[0].title, 'I.1 - Retitled');
  assert.equal(project.script.acts[0].scenes[0].$slug, 'i-1-cucumber-sandwiches-and-marriage');
  await cleanup();
});

test('setField replaces text and values, and a refused edit writes nothing', async (t) => {
  const { fs: filesystem, dir, open, cleanup } = await workspace(t);
  const session = await open();
  const beat = `${scene}/beats/algernon-prizes-the-expression-of-his-piano-playing/text`;
  const result: any = await session.edit({
    revision: session.revision, operations: [{ op: 'setField', field: beat, value: 'Algernon plays.' }],
  });
  assert.deepEqual(result.changes, [{
    kind: 'fieldChanged', $id: '34dadb89-298b-4194-be0d-1cf64b5441e1', address: beat,
    from: 'Algernon prizes the expression of his piano playing over accuracy; Lane refuses to judge it.',
    to: 'Algernon plays.',
  }]);
  const before = await filesystem.promises.readFile(join(dir, 'project.json'), 'utf8');
  await rejectsWith('wrong_kind', () => session.edit({
    revision: session.revision, operations: [{ op: 'setField', field: 'transcript', value: ['not allowed yet'] }],
  }));
  await rejectsWith('schema_violation', () => session.edit({
    revision: session.revision, operations: [{ op: 'setField', field: beat, value: 'One\r\nTwo' }],
  }));
  assert.equal(await filesystem.promises.readFile(join(dir, 'project.json'), 'utf8'), before);
  await rejectsWith('wrong_kind', () => session.edit({
    revision: session.revision, operations: [{ op: 'setField', field: scene, value: 'x' }],
  }), { operation: 0, actual: 'node' });
  await cleanup();
});

test('dryRun reports changes without writing', async (t) => {
  const { open, sceneText, changedFiles, cleanup } = await workspace(t);
  const session = await open();
  const original = await sceneText();
  const revision = session.revision;
  const result: any = await session.edit({
    revision, dryRun: true,
    operations: [
      { op: 'replaceText', field: `${scene}/text`, find: 'She and Jack blow kisses', replace: 'x' },
    ].map((op) => ({ ...op, field: 'script/acts/act-i/scenes/i-5-an-engagement-overruled/text' })),
  });
  assert.equal(result.dryRun, true);
  assert.equal(result.revision, revision);
  assert.deepEqual(result.changes.map((change: any) => change.address), ['script/acts/act-i/scenes/i-5-an-engagement-overruled/text']);
  assert.deepEqual(await changedFiles(), []);
  assert.deepEqual(result.notes, ['Operation 0: the match spanned a line break that the replacement does not keep.']);
  assert.equal(await sceneText(), original);
  assert.equal(session.revision, revision);
  await cleanup();
});

test('unknown operations and read-only sessions are refused', async (t) => {
  const { fs: filesystem, dir, open, cleanup } = await workspace(t);
  const session = await open();
  await rejectsWith('invalid_argument', () => session.edit({ revision: session.revision, operations: [{ op: 'explode' }] }));
  const readOnly = await ProjectSession.open(filesystem.promises, dir);
  await rejectsWith('unsupported', () => readOnly.edit({ revision: readOnly.revision, operations: [] }));
  await cleanup();
});

test('remove deletes a subtree and its files, detaches annotations on it, and deletes annotations', async (t) => {
  const { fs: filesystem, dir, open, changedFiles, cleanup } = await workspace(t);
  const session = await open();
  const beat = `${scene}/beats/algernon-prizes-the-expression-of-his-piano-playing`;
  const kept = 'script/acts/act-i/scenes/i-5-an-engagement-overruled/text';
  await session.edit({
    revision: session.revision,
    operations: [
      { op: 'annotate', field: `${scene}/text`, slug: 'reply', body: 'Too stiff?', find: polite },
      { op: 'annotate', field: `${beat}/text`, slug: 'beat', body: 'Beat note.' },
      { op: 'annotate', field: kept, slug: 'kept', body: 'Elsewhere.', lines: { from: 1, to: 1 } },
    ],
  });
  const beats = (session.outline({ address: `${scene}/beats`, ids: true }) as any).entries;
  const sceneId = (session.read({ address: scene }) as any).$id;

  await changedFiles();
  const result: any = await session.edit({ revision: session.revision, operations: [{ op: 'remove', node: scene }] });
  assert.deepEqual(result.changes.filter((change: any) => change.kind === 'removed').map((change: any) => change.$id).sort(),
    [sceneId, ...beats.map((entry: any) => entry.$id)].sort());
  assert.deepEqual(result.changes.filter((change: any) => change.kind === 'annotation')
    .map(({ address, effect, range }: any) => [address, effect, range]),
  [['annotations/reply', 'detached', null], ['annotations/beat', 'detached', null]]);
  assert.deepEqual(await changedFiles(), ['project.json', `deleted ${sceneFile.join('/')}`]);
  assert.deepEqual(result.notes, [`Operation 0: removed ${scene} and ${beats.length} node(s) inside it; 2 annotation(s) on its text are now detached.`]);
  await rejectsWith('not_found', async () => session.read({ address: scene }));
  const reply: any = session.read({ address: 'annotations/reply' });
  assert.deepEqual([reply.fields.range, reply.fields.touched], [null, true], 'detached, kept as evidence');

  const deleted: any = await session.edit({ revision: session.revision, operations: [{ op: 'remove', node: 'annotations/reply' }] });
  assert.deepEqual(deleted.changes.map(({ kind, address }: any) => [kind, address]), [['removed', 'annotations/reply']]);
  assert.deepEqual(deleted.notes, ['Operation 0: removed annotations/reply.']);
  const reopened = await ProjectSession.open(filesystem.promises, dir);
  assert.deepEqual((reopened.outline({ address: 'annotations' }) as any).entries.map((entry: any) => entry.address),
    ['annotations/beat', 'annotations/kept'], 'the project stays valid; the other annotation is untouched');
  await cleanup();
});

test('remove refuses non-members and later use of removed nodes in the same batch', async (t) => {
  const { open, cleanup } = await workspace(t);
  const session = await open();
  const scenes = 'script/acts/act-i/scenes';
  const beat = `${scene}/beats/algernon-prizes-the-expression-of-his-piano-playing`;
  const edit = (...operations: unknown[]) => session.edit({ revision: session.revision, operations });
  await rejectsWith('wrong_kind', () => edit({ op: 'remove', node: 'script' }));
  await rejectsWith('wrong_kind', () => edit({ op: 'remove', node: `${scene}/text` }));
  await rejectsWith('invalid_argument', () => edit({ op: 'remove', node: scene, force: true }));
  await rejectsWith('not_found', () => edit({ op: 'remove', node: scene }, { op: 'remove', node: scene }), { operation: 1 });
  await rejectsWith('not_found', () => edit({ op: 'remove', node: scene }, { op: 'retitle', node: scene, title: 'Gone' }), { operation: 1 });
  await rejectsWith('not_found', () => edit({ op: 'remove', node: scene }, { op: 'replaceText', field: `${beat}/text`, find: 'Algernon', replace: 'Algy' }), { operation: 1 });
  await rejectsWith('not_found', () => edit({ op: 'remove', node: scene }, { op: 'move', node: `${scenes}/i-2-the-cigarette-case-and-bunburying`, toCollection: `${scene}/beats` }), { operation: 1 });
  await rejectsWith('not_found', () => edit(
    { op: 'insert', collection: scenes, label: '@new', value: { $slug: 'new', title: 'New', text: '', beats: [] } },
    { op: 'remove', node: '@new' },
    { op: 'move', node: '@new', toCollection: 'script/acts/act-ii/scenes' },
  ), { operation: 2 });
  await cleanup();
});

test('edits remap annotations: unchanged words keep them, partial changes touch them, full replacement detaches', async (t) => {
  const { fs: filesystem, dir, open, cleanup } = await workspace(t);
  const session = await open();
  const text = `${scene}/text`;
  const beat = `${scene}/beats/algernon-prizes-the-expression-of-his-piano-playing/text`;
  await session.edit({
    revision: session.revision,
    operations: [
      { op: 'annotate', field: text, slug: 'reply', body: 'Whole reply.', find: polite },
      { op: 'annotate', field: text, slug: 'word', body: 'Just the word.', find: 'polite' },
      { op: 'annotate', field: text, slug: 'question', body: 'Earlier line.', find: 'Did you hear what I was playing, Lane?' },
      { op: 'annotate', field: beat, slug: 'beat', body: 'Beat note.' },
    ],
  });
  const anchors = () => Object.fromEntries((session.outline({ address: 'annotations' }) as any).entries.map((entry: any) => {
    const slug = entry.address.split('/').pop();
    const { fields } = session.read({ address: entry.address }) as any;
    return [slug, { range: fields.range, touched: fields.touched }];
  }));

  // "Lane" -> "Mr. Lane" before the reply shifts it; "polite" -> "proper" replaces all of "word" and part of "reply".
  const edited: any = await session.edit({
    revision: session.revision,
    operations: [
      { op: 'replaceText', field: text, find: 'playing, Lane?', replace: 'playing, Mr. Lane?' },
      { op: 'replaceText', field: text, find: "I didn't think it polite", replace: "I didn't think it proper" },
      { op: 'setField', field: beat, value: 'Algernon plays.' },
    ],
  });
  assert.deepEqual(edited.changes.filter((change: any) => change.kind === 'annotation')
    .map(({ address, effect, target, lines }: any) => [address, effect, target, lines]), [
    ['annotations/reply', 'touched', text, { from: 12, to: 12 }],
    ['annotations/word', 'detached', text, undefined],
    ['annotations/question', 'touched', text, { from: 9, to: 9 }],
    ['annotations/beat', 'detached', beat, undefined],
  ]);
  assert.deepEqual(anchors(), {
    reply: { range: { from: 317, to: 357 }, touched: true },
    word: { range: null, touched: true },
    question: { range: { from: 267, to: 309 }, touched: true },
    beat: { range: null, touched: true },
  });
  const quotes = (session.read({ address: text, lines: { from: 9, to: 12 } }) as any).annotations
    .map((annotation: any) => [annotation.address, annotation.quote]);
  assert.deepEqual(quotes, [
    ['annotations/reply', 'I didn’t think it proper to listen, sir.'],
    ['annotations/word', undefined],
    ['annotations/question', 'Did you hear what I was playing, Mr. Lane?'],
  ], 'a detached annotation is still listed on its field, without a range or quote');
  const reopened = await ProjectSession.open(filesystem.promises, dir);
  assert.equal((reopened.outline({ address: 'annotations' }) as any).entries.length, 4, 'the remapped project is valid');
  await cleanup();
});

test('annotate covers a whole field, a quote, a span, or lines, and stores source text by identity', async (t) => {
  const { fs: filesystem, dir, open, cleanup } = await workspace(t);
  const session = await open();
  const scene5 = 'script/acts/act-i/scenes/i-5-an-engagement-overruled';
  const beat = `${scene}/beats/algernon-prizes-the-expression-of-his-piano-playing/text`;
  const result: any = await session.edit({
    revision: session.revision,
    operations: [
      { op: 'annotate', field: `${scene5}/text`, slug: 'tighten-the-overruling', body: 'Tighten this.', lines: { from: 1, to: 33 } },
      { op: 'annotate', field: `${scene}/text`, slug: 'lane-reply', body: 'Too dry?', find: "I didn't think it polite to listen, sir." },
      { op: 'annotate', field: `${scene}/text`, slug: 'opening-exchange', body: 'Line one\nline two',
        find: 'Did you hear what I was playing', findEnd: 'polite to listen, sir.' },
      { op: 'annotate', field: beat, slug: 'beat-note', body: 'Accurate.' },
    ],
  });
  assert.deepEqual(result.notes, [
    `Operation 0: annotations/tighten-the-overruling covers lines 1-33 of ${scene5}/text.`,
    `Operation 1: annotations/lane-reply covers line 12 of ${scene}/text.`,
    `Operation 2: annotations/opening-exchange covers lines 9-12 of ${scene}/text.`,
    `Operation 3: annotations/beat-note covers line 1 of ${beat}.`,
  ]);
  const read: any = session.read({ address: `${scene}/text`, lines: { from: 12, to: 12 } });
  assert.deepEqual(read.annotations.map(({ address, range, lines, quote }: any) => ({ address, range, lines, quote })), [
    { address: 'annotations/lane-reply', range: { from: 313, to: 353 }, lines: { from: 12, to: 12 },
      quote: 'I didn’t think it polite to listen, sir.' },
    { address: 'annotations/opening-exchange', range: { from: 267, to: 353 }, lines: { from: 9, to: 12 },
      quote: 'Did you hear what I was playing, Lane? LANE. I didn’t think it polite to listen,…' },
  ]);
  const stored: any = session.read({ address: 'annotations/lane-reply' });
  assert.deepEqual(stored.fields.source.from, 313);
  const { document, files } = await readProjectFiles(filesystem.promises, dir) as any;
  const [, , exchange, beatNote] = document.annotations;
  assert.deepEqual([exchange.source.text, exchange.body], [{ $file: 'text.txt' }, { $file: 'body.md' }]);
  assert(files.has(`files/${exchange.$id.slice(0, 2)}/${exchange.$id}/body.md`));
  assert.equal(typeof beatNote.source.text, 'string');
  const reopened = await ProjectSession.open(filesystem.promises, dir);
  assert.equal((reopened.outline({ address: 'annotations' }) as any).entries.length, 4);

  const resolved: any = await session.edit({
    revision: session.revision, operations: [{ op: 'setField', field: 'annotations/lane-reply/resolved', value: true }],
  });
  assert.equal(resolved.changes[0].to, true);
  await cleanup();
});

test('annotate rejects bad slugs, collisions, annotations of annotations, and unmatched quotes', async (t) => {
  const { open, cleanup } = await workspace(t);
  const session = await open();
  const annotateWith = (extra: Record<string, unknown>) => session.edit({
    revision: session.revision,
    operations: [{ op: 'annotate', field: `${scene}/text`, slug: 'note', body: 'Note.', ...extra }],
  });
  await rejectsWith('invalid_slug', () => annotateWith({ slug: 'Not A Slug' }));
  await rejectsWith('ambiguous_match', () => annotateWith({ find: 'sir.' }), { found: 6 });
  await rejectsWith('no_match', () => annotateWith({ find: 'I didn’t think', findEnd: 'Did you hear' }));
  await rejectsWith('invalid_argument', () => annotateWith({ findEnd: 'sir.' }));
  await annotateWith({ find: polite });
  await rejectsWith('collision', () => annotateWith({ find: 'Did you hear' }), { address: 'annotations/note' });
  await rejectsWith('wrong_kind', () => session.edit({
    revision: session.revision,
    operations: [{ op: 'annotate', field: 'annotations/note/body', slug: 'meta', body: 'No.' }],
  }));
  await rejectsWith('invalid_argument', () => session.edit({
    revision: session.revision,
    operations: [{ op: 'setField', field: 'annotations/note/range', value: { from: 0, to: 1 } }],
  }), { settable: ['body', 'resolved'] });
  await session.edit({
    revision: session.revision,
    operations: [
      { op: 'annotate', field: `${scene}/title`, slug: 'title-note', body: 'Shorter?' },
      { op: 'retitle', node: scene, title: 'I.1' },
    ],
  });
  assert.deepEqual((session.read({ address: 'annotations/title-note/range' }) as any).value, null,
    'an annotation made earlier in the batch is remapped by later operations');
  await cleanup();
});

test('setSlug and freshenSlug rename a node: descendants follow, no files move, annotation paths follow', async (t) => {
  const { fs: filesystem, dir, open, changedFiles, cleanup } = await workspace(t);
  const session = await open();
  await session.edit({
    revision: session.revision,
    operations: [{ op: 'annotate', field: `${scene}/text`, slug: 'reply', body: 'Check.', find: polite }],
  });
  const renamed = 'script/acts/act-i/scenes/i-1-cucumber-sandwiches';
  await changedFiles();
  const result: any = await session.edit({
    revision: session.revision,
    operations: [
      { op: 'retitle', node: scene, title: 'I.1 - Cucumber Sandwiches' },
      { op: 'freshenSlug', node: scene },
    ],
  });
  assert.deepEqual(await changedFiles(), ['project.json'], 'text is stored by identity, so no files move');
  assert.equal(result.notes[1], `Operation 1: ${scene} is now ${renamed}; its descendants' addresses follow.`);
  assert.deepEqual(result.changes.find((change: any) => change.kind === 'slugChanged'),
    { kind: 'slugChanged', $id: '25c96788-3df6-4aa7-a532-ccc5064303e8', from: scene, to: renamed });
  assert.equal(result.changes.some((change: any) => change.address?.startsWith('annotations/')), false,
    'the annotation path follows silently');
  assert.deepEqual((session.read({ address: `${renamed}/text`, lines: { from: 12, to: 12 } }) as any).annotations
    .map((annotation: any) => annotation.address), ['annotations/reply']);
  assert.equal((session.read({ address: 'annotations/reply/target' }) as any).value.$ref.path, `${renamed}/text`);
  assert.equal((await session.invoke('read', { address: scene }) as any).error.code, 'not_found');
  const beat = `${renamed}/beats/algernon-prizes-the-expression-of-his-piano-playing`;
  const fresh: any = await session.edit({ revision: session.revision, operations: [{ op: 'freshenSlug', node: beat }] });
  assert.equal(fresh.notes[0], `Operation 0: ${beat} already has the slug algernon-prizes-the-expression-of-his-piano-playing.`,
    'a beat derives from the first eight words of its text, as the fixture did');
  const reopened = await ProjectSession.open(filesystem.promises, dir);
  assert.equal((reopened.read({ address: renamed }) as any).$id, '25c96788-3df6-4aa7-a532-ccc5064303e8');
  await cleanup();
});

test('slug swaps succeed in one batch; final collisions, invalid slugs, and nodes without slugs are refused', async (t) => {
  const { open, cleanup } = await workspace(t);
  const session = await open();
  const nine = 'script/acts/act-i/scenes/i-9-packing-for-bunbury';
  const ten = 'script/acts/act-i/scenes/i-10-the-shirt-cuff-secret';
  await session.edit({
    revision: session.revision,
    operations: [
      { op: 'setSlug', node: nine, slug: 'i-10-the-shirt-cuff-secret' },
      { op: 'setSlug', node: ten, slug: 'i-9-packing-for-bunbury' },
    ],
  });
  const entries = (session.outline({ address: 'script/acts/act-i/scenes', limit: 10 }) as any).entries.slice(8);
  assert.deepEqual(entries.map(({ address, title }: any) => [address, title]), [
    [ten, 'I.9 - Packing for Bunbury'], [nine, 'I.10 - The Shirt-cuff Secret'],
  ]);
  await rejectsWith('collision', () => session.edit({
    revision: session.revision,
    operations: [{ op: 'retitle', node: nine, title: 'Opening' }, { op: 'setSlug', node: nine, slug: 'i-10-the-shirt-cuff-secret' }],
  }), { address: ten, operation: 1 });
  await rejectsWith('collision', () => session.edit({
    revision: session.revision,
    operations: [
      { op: 'retitle', node: 'script/acts/act-i/scenes/i-2-the-cigarette-case-and-bunburying', title: 'I.1 - Cucumber Sandwiches and Marriage' },
      { op: 'freshenSlug', node: 'script/acts/act-i/scenes/i-2-the-cigarette-case-and-bunburying' },
    ],
  }), { address: scene, operation: 1, derived: 'i-1-cucumber-sandwiches-and-marriage' });
  await rejectsWith('invalid_slug', () => session.edit({
    revision: session.revision, operations: [{ op: 'setSlug', node: nine, slug: 'Bad Slug' }],
  }), { operation: 0 });
  await rejectsWith('invalid_slug', () => session.edit({
    revision: session.revision, operations: [{ op: 'retitle', node: nine, title: '1999' }, { op: 'freshenSlug', node: nine }],
  }), { derived: '1999', operation: 1 });
  await rejectsWith('wrong_kind', () => session.edit({
    revision: session.revision, operations: [{ op: 'setSlug', node: 'script', slug: 'play' }],
  }));
  await cleanup();
});

test('the api.md restructuring example: move a run, retitle by base address, insert with a label, fill it', async (t) => {
  const { fs: filesystem, dir, open, changedFiles, cleanup } = await workspace(t);
  const session = await open();
  const nine = 'script/acts/act-i/scenes/i-9-packing-for-bunbury';
  const ten = 'script/acts/act-i/scenes/i-10-the-shirt-cuff-secret';
  const lastBeat = `${scene}/beats/algernon-dismisses-lane-then-blames-the-lower-orders`;
  await session.edit({
    revision: session.revision, operations: [{ op: 'annotate', field: `${ten}/text`, slug: 'cuff', body: 'Check.', lines: { from: 1, to: 2 } }],
  });
  await changedFiles();
  const result: any = await session.edit({
    revision: session.revision,
    operations: [
      { op: 'move', node: nine, through: ten, toCollection: 'script/acts/act-ii/scenes', atStart: true },
      { op: 'retitle', node: ten, title: 'II.0 - The Shirt-Cuff Secret' },
      { op: 'insert', collection: 'script/acts/act-i/scenes', label: '@dinner', after: scene,
        value: { $slug: 'i-1a-after-dinner', title: 'I.1a - After Dinner', text: '', beats: [] } },
      { op: 'move', node: lastBeat, toCollection: '@dinner/beats' },
    ],
  });
  const dinner = 'script/acts/act-i/scenes/i-1a-after-dinner';
  assert.equal(result.notes.at(-1), `@dinner is ${dinner} ($id ${(session.read({ address: dinner }) as any).$id}).`);
  assert.deepEqual(await changedFiles(), ['project.json'], 'moves keep text files in place');
  const kinds = result.changes.map((change: any) => [change.kind, change.to ?? change.address]);
  assert.deepEqual(kinds.filter(([kind]: any) => kind === 'moved'), [
    ['moved', `${dinner}/beats/algernon-dismisses-lane-then-blames-the-lower-orders`],
    ['moved', 'script/acts/act-ii/scenes/i-9-packing-for-bunbury'],
    ['moved', 'script/acts/act-ii/scenes/i-10-the-shirt-cuff-secret'],
  ], 'in the final state\'s narrative order');
  assert(kinds.some(([kind, address]: any) => kind === 'added' && address === dinner));

  const act1 = (session.outline({ address: 'script/acts/act-i/scenes', limit: 20 }) as any).entries.map((entry: any) => entry.address);
  assert.deepEqual(act1.slice(0, 2), [scene, dinner]);
  assert.equal(act1.length, 9);
  const act2 = (session.outline({ address: 'script/acts/act-ii/scenes', limit: 3 }) as any).entries;
  assert.deepEqual(act2.map((entry: any) => [entry.position, entry.title]), [
    [1, 'I.9 - Packing for Bunbury'], [2, 'II.0 - The Shirt-Cuff Secret'], [3, 'II.1 - Lessons, Diaries, and a Lost Novel'],
  ]);
  const movedTen = 'script/acts/act-ii/scenes/i-10-the-shirt-cuff-secret';
  assert.equal((session.read({ address: movedTen }) as any).$id, '408387ae-5f57-4b45-a188-055da7f41874');
  assert.equal((session.read({ address: 'annotations/cuff/target' }) as any).value.$ref.path, `${movedTen}/text`);
  assert.deepEqual((session.read({ address: `${movedTen}/text`, lines: { from: 1, to: 1 } }) as any).annotations
    .map((annotation: any) => annotation.address), ['annotations/cuff']);
  const reopened = await ProjectSession.open(filesystem.promises, dir);
  assert.equal((reopened.outline({ address: `${dinner}/beats` }) as any).entries.length, 1);
  await cleanup();
});

test('insert gives new identities throughout and stores long text by identity', async (t) => {
  const { open, changedFiles, cleanup } = await workspace(t);
  const session = await open();
  const result: any = await session.edit({
    revision: session.revision,
    operations: [
      { op: 'insert', collection: 'script/acts/act-i/scenes', atStart: true, label: '@prologue',
        value: { $slug: 'prologue', title: 'Prologue', text: 'ALGERNON.\nGood evening.', beats: [{ $slug: 'greeting', text: 'Algernon greets the audience.' }] } },
      { op: 'insert', collection: '@prologue/beats', value: { $slug: 'farewell', text: 'He leaves.' } },
    ],
  });
  const prologue: any = session.read({ address: 'script/acts/act-i/scenes/prologue' });
  assert.equal(prologue.position, 1);
  assert.deepEqual(await changedFiles(), ['project.json', `files/${prologue.$id.slice(0, 2)}/${prologue.$id}/text.txt`]);
  const beats = (session.outline({ address: 'script/acts/act-i/scenes/prologue/beats', ids: true }) as any).entries;
  assert.deepEqual(beats.map((entry: any) => entry.address.split('/').pop()), ['greeting', 'farewell']);
  assert.equal(new Set([prologue.$id, ...beats.map((entry: any) => entry.$id)]).size, 3);
  await cleanup();
});

test('move and insert reject wrong kinds, bad positions, labels, identities, and final collisions', async (t) => {
  const { open, cleanup } = await workspace(t);
  const session = await open();
  const scenes = 'script/acts/act-i/scenes';
  const edit = (...operations: unknown[]) => session.edit({ revision: session.revision, operations });
  await rejectsWith('invalid_argument', () => edit({ op: 'move', node: scene, toCollection: `${scene}/beats` }));
  await rejectsWith('invalid_argument', () => edit(
    { op: 'move', node: scene, toCollection: 'script/acts/act-ii/scenes', after: `${scenes}/i-2-the-cigarette-case-and-bunburying` }),
  { after: `${scenes}/i-2-the-cigarette-case-and-bunburying` });
  await rejectsWith('invalid_argument', () => edit(
    { op: 'move', node: `${scenes}/i-10-the-shirt-cuff-secret`, through: `${scenes}/i-9-packing-for-bunbury`, toCollection: 'script/acts/act-ii/scenes' }));
  await rejectsWith('invalid_argument', () => edit({ op: 'insert', collection: scenes, label: 'dinner', value: { $slug: 'x', title: 'X', text: '', beats: [] } }));
  await rejectsWith('not_found', () => edit({ op: 'move', node: scene, toCollection: '@nowhere/beats' }));
  await rejectsWith('invalid_argument', () => edit({ op: 'insert', collection: scenes, value: { $id: randomUUID(), $slug: 'x', title: 'X', text: '', beats: [] } }));
  await rejectsWith('invalid_slug', () => edit({ op: 'insert', collection: scenes, value: { title: 'X', text: '', beats: [] } }));
  await rejectsWith('invalid_argument', () => edit({ op: 'insert', collection: 'annotations', value: { $slug: 'x' } }));
  await rejectsWith('collision', () => edit(
    { op: 'retitle', node: scene, title: 'Same' },
    { op: 'insert', collection: scenes, value: { $slug: 'i-1-cucumber-sandwiches-and-marriage', title: 'Copy', text: '', beats: [] } },
  ), { address: scene, operation: 1 });
  await rejectsWith('collision', () => edit(
    { op: 'move', node: 'script/acts/act-ii/scenes/ii-1-lessons-diaries-and-a-lost-novel', toCollection: scenes },
    { op: 'setSlug', node: 'script/acts/act-ii/scenes/ii-1-lessons-diaries-and-a-lost-novel', slug: 'i-1-cucumber-sandwiches-and-marriage' },
  ), { address: scene, operation: 1 });
  await cleanup();
});

test('edits can name nodes by $id wherever they take an address', async () => {
  const base = await loadProject(fs.promises, fileURLToPath(new URL('../fixtures/earnest', import.meta.url)));
  const ids = new Map([...walkProject(base, resolveAddress(base, ''))]
    .flatMap((item) => (item.kind === 'node' ? [[item.address, item.id] as const] : [])));
  const apply = (operations: readonly object[]) => applyBatch(base, operations);
  /** The operation with each address from its longest part that names a node replaced by that node's $id. */
  const byId = (operation: object) => Object.fromEntries(Object.entries(operation).map(([name, value]) => {
    if (!['field', 'node', 'through', 'collection', 'toCollection', 'after'].includes(name)) return [name, value];
    const segments = value.split('/');
    const length = segments.findLastIndex((_: string, index: number) => ids.has(segments.slice(0, index + 1).join('/'))) + 1;
    return [name, [`#${ids.get(segments.slice(0, length).join('/'))}`, ...segments.slice(length)].join('/')];
  }));
  const scenes = 'script/acts/act-i/scenes';
  const act2 = 'script/acts/act-ii/scenes';
  const operations = [
    { op: 'replaceText', field: `${scene}/text`, find: polite, replace: 'Quiet.' },
    { op: 'setField', field: 'script/title', value: 'Earnest' },
    { op: 'retitle', node: scene, title: 'Tea' },
    // Later operations still find the node, although its address changes here.
    { op: 'freshenSlug', node: scene },
    { op: 'move', node: scene, toCollection: act2, after: `${act2}/ii-1-lessons-diaries-and-a-lost-novel` },
    { op: 'setSlug', node: scene, slug: 'teatime' },
    { op: 'move', node: `${scenes}/i-9-packing-for-bunbury`, through: `${scenes}/i-10-the-shirt-cuff-secret`, toCollection: act2, atStart: true },
    { op: 'remove', node: `${scenes}/i-5-an-engagement-overruled` },
  ];
  assert.equal(byId(operations[0]!).field, '#25c96788-3df6-4aa7-a532-ccc5064303e8/text');
  const [expected, actual] = [apply(operations), apply(operations.map(byId))];
  assert(sameProject(actual.model, expected.model));
  assert.deepEqual(actual.notes, expected.notes);

  // By $id after an operation that used an address, and from the root's $id to a field deep inside.
  const mixed = [operations[5]!, operations[2]!, { op: 'setField', field: 'script/acts/act-i/title', value: 'One' }];
  const root = `#${ids.get('')}`;
  assert(sameProject(apply([mixed[0]!, byId(mixed[1]!), { ...mixed[2]!, field: `${root}/script/acts/act-i/title` }]).model, apply(mixed).model));

  const added = [
    { op: 'insert', collection: scenes, after: scene, value: { $slug: 'supper', title: 'Supper', text: '', beats: [] } },
    { op: 'annotate', field: `${scene}/text`, slug: 'reply', body: 'Check.', find: polite },
  ];
  const { model } = apply(added.map(byId));
  assert.equal((resolveAddress(model, `${scenes}/supper`) as any).position, 2);
  assert.equal((resolveAddress(model, 'annotations/reply/target') as any).value.$ref.path, `${scene}/text`);

  const refused = (operation: object, details: Record<string, unknown>, before: readonly object[] = []) =>
    rejectsWith('not_found', async () => apply([...before, operation]), details);
  const unknown = randomUUID();
  await refused({ op: 'remove', node: `#${unknown}` }, { $id: unknown, operation: 0 });
  await refused({ op: 'setField', field: `#${ids.get(scene)}/nothing`, value: '' }, { address: `${scene}/nothing` });
  const removal = byId({ op: 'remove', node: scene });
  await refused(byId({ op: 'retitle', node: scene, title: 'Tea' }), { $id: ids.get(scene), operation: 1 }, [removal]);
});

const emptyPlay = (): ProjectModel => ({
  document: { $format: projectFormat, $type: 'play', $id: randomUUID(), title: { $text: 'title' } }, texts: new Map([['title', 'Tea for Two']]),
});
const at = (model: ProjectModel, address: string): any => resolveAddress(model, address);
const beatOf = ($slug: string, text: string) => ({ $slug, $type: 'beat', text });

test('a play that starts as a title gains beats, then priorities, and then scenes that group the beats', () => {
  const started = applyBatch(emptyPlay(), [
    { op: 'addField', field: 'beats', value: [beatOf('bell', 'The bell rings.'), beatOf('cake', 'Cake is cut.')] },
    { op: 'insert', collection: 'beats', value: beatOf('exit', 'Lane leaves.'), after: 'beats/cake' },
  ]);
  const [bell, cake, exit] = at(started.model, 'beats').items;
  const rated = applyBatch(started.model, ['bell', 'cake', 'exit'].map((slug, index) => ({ op: 'addField', field: `beats/${slug}/priority`, value: index }))).model;
  const noted = applyBatch(rated, [{ op: 'annotate', field: 'beats/cake/text', slug: 'why', body: 'Why cake?' }]).model;
  assert.equal(at(noted, 'annotations').items.length, 1, 'the list of annotations is made when it is needed');
  const session = new ProjectSession(noted);
  assert.deepEqual((session.outline({ address: 'annotations' }) as any).entries[0].fields, { body: 'Why cake?' });
  assert.deepEqual((session.outline({ address: 'beats' }) as any).entries[1].fields, { text: 'Cake is cut.', priority: 1 });

  const grouped = applyBatch(noted, [
    { op: 'addField', field: 'scenes', value: [{ $slug: 'arrivals', $type: 'scene', title: 'Arrivals', text: '', beats: [] }] },
    { op: 'move', node: 'beats/bell', through: 'beats/cake', toCollection: 'scenes/arrivals/beats' },
    { op: 'insert', collection: 'scenes', label: '@end', value: { $slug: 'end', title: 'The end' } },
    { op: 'addField', field: '@end/beats', value: [] },
    { op: 'move', node: 'beats/exit', toCollection: '@end/beats' },
    { op: 'removeField', field: 'beats' },
  ]);
  assert.deepEqual(at(grouped.model, 'scenes/arrivals/beats').items.map(({ $id }: any) => $id), [bell.$id, cake.$id]);
  assert.deepEqual(at(grouped.model, 'scenes/end/beats').items.map(({ $id }: any) => $id), [exit.$id]);
  assert.equal(at(grouped.model, 'scenes/end').type, 'scene', 'like the other scenes');
  assert.equal(at(grouped.model, 'scenes/arrivals/beats/cake/priority').value, 1);
  assert.equal(at(grouped.model, 'annotations/why/target').value.$ref.path, 'scenes/arrivals/beats/cake/text');
  assert.throws(() => at(grouped.model, 'beats'));
  assert.deepEqual(grouped.model.texts.size, noted.texts.size + 3);
});

test('only addField adds a field, so a typing mistake cannot', async () => {
  const play = applyBatch(emptyPlay(), [{ op: 'addField', field: 'scenes', value: [] }]).model;
  const refused = (code: string, operation: object, details?: Record<string, unknown>) => rejectsWith(code, async () => applyBatch(play, [operation]), details);
  const hint = 'Check the name. To add a new field, use addField.';
  await refused('not_found', { op: 'insert', collection: 'scene', value: { $slug: 'one' } }, { hint, suggestions: ['scenes', 'title'] });
  await refused('not_found', { op: 'setField', field: 'titel', value: 'x' }, { hint });
  await refused('not_found', { op: 'setField', field: 'scenes/one/title', value: 'x' }, { hint: undefined });

  await refused('collision', { op: 'addField', field: 'title', value: 'x' });
  for (const field of ['Notes', 'my notes', 'con', '$type', '']) await refused('invalid_argument', { op: 'addField', field, value: 'x' });
  for (const value of [null, {}, { title: 'x' }, ['x'], [1], NaN]) await refused('invalid_argument', { op: 'addField', field: 'notes', value });
  await refused('invalid_argument', { op: 'addField', field: 'notes' });
  await refused('invalid_slug', { op: 'insert', collection: 'scenes', value: { title: 'x' } });
  await refused('invalid_argument', { op: 'insert', collection: 'scenes', value: { $slug: 'one', cast: { name: 'x' } } });
  await refused('wrong_kind', { op: 'addField', field: 'title/more', value: 'x' });
  await refused('wrong_kind', { op: 'addField', field: 'scenes/more', value: 'x' });
  for (const operation of [{ op: 'addField', value: [] }, { op: 'removeField' }, { op: 'renameField', name: 'notes' }]) {
    await refused(operation.op === 'addField' ? 'invalid_argument' : 'not_found', { ...operation, field: 'annotations' });
  }
  const numbered = applyBatch(play, [{ op: 'addField', field: 'priority', value: 1 }]).model;
  assert.equal(at(applyBatch(numbered, [{ op: 'setField', field: 'priority', value: true }]).model, 'priority').value, true);
  for (const value of ['high', null, [], {}]) {
    await rejectsWith('invalid_argument', async () => applyBatch(numbered, [{ op: 'setField', field: 'priority', value }]));
  }
});

test('a renamed field keeps its text and notes, and a removed one detaches them', async () => {
  const play = applyBatch(emptyPlay(), [
    { op: 'addField', field: 'notes', value: 'It rains.' }, { op: 'addField', field: 'beats', value: [beatOf('bell', 'The bell rings.')] },
    { op: 'annotate', field: 'notes', slug: 'why', body: 'Why?', find: 'rains' },
  ]).model;
  const note = (model: ProjectModel) => at(model, 'annotations/why').value;
  const renamed = applyBatch(play, [
    { op: 'renameField', field: 'notes', name: 'ideas' },
    { op: 'replaceText', field: 'notes', find: 'It', replace: 'Now it' }, // Addresses are those before the edit.
    { op: 'renameField', field: 'beats', name: 'moments' },
    { op: 'insert', collection: 'beats', value: beatOf('exit', 'Lane leaves.') },
    { op: 'addField', field: 'notes', value: 'New.' },
    { op: 'setField', field: 'notes', value: 'Newer.' },
  ]).model;
  assert.equal(at(renamed, 'ideas').textId, at(play, 'notes').textId);
  assert.deepEqual([at(renamed, 'ideas').text, at(renamed, 'notes').text], ['Now it rains.', 'Newer.']);
  assert.deepEqual([note(renamed).target.$ref.path, note(renamed).target.$ref.field, note(renamed).range], ['ideas', 'ideas', { from: 7, to: 12 }]);
  assert.deepEqual(at(renamed, 'moments').items.map(({ $slug }: any) => $slug), ['bell', 'exit']);
  const twice = applyBatch(play, [
    { op: 'renameField', field: 'notes', name: 'ideas' }, { op: 'renameField', field: 'notes', name: 'remarks' },
    { op: 'replaceText', field: 'notes', find: 'rains', replace: 'pours' },
    { op: 'addField', field: 'extra', value: 'x' }, { op: 'renameField', field: 'extra', name: 'more' }, { op: 'setField', field: 'extra', value: 'y' },
  ]).model;
  assert.deepEqual([at(twice, 'remarks').text, at(twice, 'more').text], ['It pours.', 'y']);

  const removed = applyBatch(play, [{ op: 'removeField', field: 'notes' }]);
  assert.deepEqual([note(removed.model).range, note(removed.model).touched], [null, true]);
  assert.equal(removed.model.texts.has(at(play, 'notes').textId), false);
  assert.match(removed.notes[0]!, /1 annotation\(s\) on it are now detached/);

  const refused = (code: string, ...operations: object[]) => rejectsWith(code, async () => applyBatch(play, operations));
  await refused('invalid_argument', { op: 'removeField', field: 'beats' });
  await refused('wrong_kind', { op: 'removeField', field: 'beats/bell' });
  await refused('collision', { op: 'renameField', field: 'notes', name: 'beats' });
  await refused('invalid_argument', { op: 'renameField', field: 'notes', name: 'Notes' });
  await refused('invalid_argument', { op: 'renameField', field: 'notes', name: 'annotations' });
  await refused('invalid_argument', { op: 'removeField', field: 'annotations/why/body' });
  await refused('not_found', { op: 'removeField', field: 'notes' }, { op: 'setField', field: 'notes', value: 'x' });
  const earnest = await loadProject(fs.promises, fileURLToPath(new URL('../fixtures/earnest', import.meta.url)));
  for (const more of [{ op: 'removeField' }, { op: 'renameField', name: 'play' }]) {
    await rejectsWith('wrong_kind', async () => applyBatch(earnest, [{ ...more, field: 'script' }]));
  }
});

test('a new node gets the type of its list, and is compared with its guide', async () => {
  const earnest = await loadProject(fs.promises, fileURLToPath(new URL('../fixtures/earnest', import.meta.url)));
  const insert = (collection: string, value: object, base = earnest) => applyBatch(base, [{ op: 'insert', collection, value: { $slug: 'new', ...value } }]);
  const scenes = 'script/acts/act-i/scenes';
  const plain = insert(scenes, { title: 'New', text: '', beats: [{ $slug: 'one', text: 'x' }] });
  assert.deepEqual([at(plain.model, `${scenes}/new`).type, at(plain.model, `${scenes}/new/beats/one`).type], ['scene', 'beat']);
  assert.deepEqual(plain.notes, [`Operation 0: inserted a scene into ${scenes}.`]);
  const empty = insert(scenes, { title: 'New', text: '', beats: [] }).model;
  assert.equal(at(insert(`${scenes}/new/beats`, { text: 'x' }, empty).model, `${scenes}/new/beats/new`).type, 'beat', 'its guide says what an empty list is for');
  const odd = insert(scenes, { titel: 'New', text: '' });
  assert.equal(at(odd.model, `${scenes}/new/titel`).text, 'New');
  assert.match(odd.notes[0]!, /the new scene has titel, which the guide for scene does not mention; it has no title or beats, which the guide for scene does/);
  assert.equal(at(insert(scenes, { $type: 'interlude' }).model, `${scenes}/new`).type, 'interlude');
  assert.equal(at(insert('fragments', { text: 'x' }).model, 'fragments/new').type, undefined);

  // A beat can go among the scenes, and stays a beat.
  const moved = applyBatch(earnest, [{ op: 'move', node: `${scene}/beats/algernon-prizes-the-expression-of-his-piano-playing`, toCollection: 'script/characters' }]).model;
  assert.equal(at(moved, 'script/characters/algernon-prizes-the-expression-of-his-piano-playing').type, 'beat');
  const noted = applyBatch(earnest, [{ op: 'annotate', field: `${scene}/text`, slug: 'why', body: 'Why?' }]).model;
  await rejectsWith('invalid_argument', async () => applyBatch(noted, [{ op: 'move', node: 'annotations/why', toCollection: 'fragments' }]));
});

test('setType changes what a node is, and nothing else', async () => {
  const play = applyBatch(emptyPlay(), [{ op: 'addField', field: 'beats', value: [beatOf('bell', 'The bell rings.')] }]).model;
  const set = (type: unknown, node = 'beats/bell') => applyBatch(play, [{ op: 'setType', node, type }]).model;
  const { $type: _, ...rest } = at(play, 'beats/bell').value;
  assert.deepEqual(at(set('moment'), 'beats/bell').value, { ...rest, $type: 'moment' });
  assert.deepEqual(at(set(null), 'beats/bell').value, rest);
  assert.equal(at(set('novel', ''), '').type, 'novel');
  for (const type of ['annotation', 'Beat', '', undefined, 1]) await rejectsWith('invalid_argument', async () => set(type));
  await rejectsWith('wrong_kind', async () => set('moment', 'beats'));
});

test('a removed node is put back with its original identities and texts', async () => {
  const fixture = await loadProject(fs.promises, fileURLToPath(new URL('../fixtures/earnest', import.meta.url)));
  const scenes = 'script/acts/act-i/scenes';
  const before = applyBatch(fixture, [
    { op: 'annotate', field: `${scene}/text`, slug: 'reply', body: 'Check.', find: polite },
  ]).model;
  const act = (resolveAddress(before, 'script/acts/act-i') as any).id;
  const second = (resolveAddress(before, `${scenes}/i-2-the-cigarette-case-and-bunburying`) as any).id;
  const node = (resolveAddress(before, scene) as any).value;
  const { model: removed } = applyBatch(before, [{ op: 'remove', node: scene }]);
  const restoration = { node, texts: before.texts, collection: `#${act}/scenes` };
  const restore = (more: object = {}, base = removed) => restoreNode(base, { ...restoration, ...more });

  const restored = restore({ atStart: true });
  assert.deepEqual((resolveAddress(restored, scene) as any).value, node);
  assert.deepEqual(restored.document.script, before.document.script);
  assert.deepEqual(restored.texts, before.texts);
  const [annotation] = restored.document.annotations as any[];
  assert.deepEqual([annotation.range, annotation.touched], [null, true], 'its annotations stay detached');
  assert.throws(() => resolveAddress(removed, scene), 'the base is unchanged');

  const position = (model: ProjectModel, address = scene) => (resolveAddress(model, address) as any).position;
  assert.equal(position(restore({ after: `#${second}` })), 2);
  assert.equal(position(restore()), 10);
  const elsewhere = restore({ collection: 'script/acts/act-ii/scenes' });
  assert.equal(resolveAddress(elsewhere, 'annotations/reply/target').kind, 'valueField');
  assert.equal((elsewhere.document.annotations as any[])[0].target.$ref.path, `${scene.replace('act-i', 'act-ii')}/text`);

  const taken = applyBatch(removed, [{ op: 'setSlug', node: `#${second}`, slug: node.$slug }]).model;
  const refused = (code: string, run: () => unknown, details?: Record<string, unknown>) => rejectsWith(code, async () => run(), details);
  await refused('collision', () => restore({}, taken), { address: scene });
  assert.equal(position(restore({ node: { ...node, $slug: 'tea' } }, taken), `${scenes}/tea`), 10);

  await refused('invalid_argument', () => restore({}, before), { $id: node.$id });
  const beat = node.beats[0];
  await refused('invalid_argument', () => restore({ node: { ...beat, $id: randomUUID() }, collection: `#${second}/beats` }, before),
    { text: beat.text.$text });
  await refused('invalid_argument', () => restore({ texts: new Map([...before.texts].filter(([id]) => id !== node.title.$text)) }), { text: node.title.$text });
  assert.equal(position(restore({ collection: `#${second}/beats` }), `${scenes}/i-2-the-cigarette-case-and-bunburying/beats/${node.$slug}`) > 1, true, 'any list will do');
  await refused('not_found', () => restore({ collection: `#${node.$id}/beats` }), { $id: node.$id });
  const operation = { op: 'restore', ...restoration };
  await refused('invalid_argument', () => applyBatch(removed, [operation]));
});

test('a crash after the journal is published is completed when the session reopens', async (t) => {
  const { fs: filesystem, dir, open, sceneText, cleanup } = await workspace(t);
  const crashing = await open({ afterStep: (step: string) => { if (step === 'published') throw new Error('crash'); } });
  await assert.rejects(crashing.edit({
    revision: crashing.revision,
    operations: [{ op: 'replaceText', field: `${scene}/text`, find: polite, replace: 'Recovered.' }],
  }), /crash/);
  assert.equal((crashing.search({ query: 'Recovered.' }) as any).matches.length, 0, 'the failed session keeps its old state');
  const reopened = await open();
  assert.match(await sceneText(), /Recovered\./);
  assert.equal((reopened.search({ query: 'Recovered.' }) as any).matches.length, 1);
  assert.equal((await readProjectFiles(filesystem.promises, dir)).files.size, 31);
  await cleanup();
});

test('invoke returns edit errors in the contract shape with the operation index', async (t) => {
  const { open, cleanup } = await workspace(t);
  const session = await open();
  const result: any = await session.invoke('edit', {
    revision: session.revision,
    operations: [
      { op: 'retitle', node: scene, title: 'Fine' },
      { op: 'replaceText', field: `${scene}/text`, find: 'sir.', replace: 'x' },
    ],
  });
  assert.deepEqual([result.error.code, result.error.operation, result.error.found], ['ambiguous_match', 1, 6]);
  assert.equal(result.error.candidates.length, 5);
  assert.deepEqual(result.error.truncation, { truncated: true, returned: 5, total: 6 });
  assert.equal(result.revision, session.revision);
  await cleanup();
});
