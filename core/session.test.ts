import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ProjectSession } from './session.ts';
import { fromFiles, loadProject } from './files.ts';
import { ProjectError, projectFormat } from './project.ts';
import type { ProjectModel } from './project.ts';

const fixture = fileURLToPath(new URL('../fixtures/earnest', import.meta.url));
const scene = 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage';
const open = () => ProjectSession.open(fs.promises, fixture);

function rejectsWith(code: string, run: () => unknown): void {
  assert.throws(run, (error: unknown) => error instanceof ProjectError && error.code === code);
}

test('outline pages through Act I and continues with more', async () => {
  const session = await open();
  const first: any = session.outline({ address: 'script/acts/act-i', depth: 1, limit: 3 });
  assert.equal(first.revision, session.revision);
  assert.deepEqual(first.node, {
    address: 'script/acts/act-i', type: 'act', $id: '085472e8-67ed-4536-ac3b-0ceccb3a68f0', depth: 0, position: 1,
    title: 'Act I', childCount: { scenes: 10 }, textChars: { title: 5 },
  });
  assert.deepEqual(first.entries[0], {
    address: scene, type: 'scene', depth: 1, position: 1,
    title: 'I.1 - Cucumber Sandwiches and Marriage', childCount: { beats: 4 },
    textChars: { title: 38, text: 2131 },
  });
  assert.equal((session.outline({ address: 'script/acts/act-i', limit: 1, ids: true }) as any).entries[0].$id,
    '25c96788-3df6-4aa7-a532-ccc5064303e8');
  assert.deepEqual(first.entries.map((entry: any) => entry.address.split('/').pop()), [
    'i-1-cucumber-sandwiches-and-marriage', 'i-2-the-cigarette-case-and-bunburying', 'i-3-tea-with-lady-bracknell',
  ]);
  assert.deepEqual({ ...first.truncation, next: undefined },
    { truncated: true, reason: 'limit', returned: 3, total: 10, next: undefined });
  const rest: any = await session.more({ cursor: first.truncation.next, limit: 7 });
  assert.equal(rest.entries.length, 7);
  assert.equal(rest.entries[6].address, 'script/acts/act-i/scenes/i-10-the-shirt-cuff-secret');
  assert.equal(rest.entries[6].position, 10);
  assert.equal(rest.truncation.next, undefined);
  const beat: any = session.outline({ address: `${scene}/beats`, limit: 1 });
  assert.equal(beat.entries[0].childCount, undefined, 'empty objects are omitted');
});

test('outline shows short texts whole, honors depth, and rejects fields', async () => {
  const session = await open();
  const beats: any = session.outline({ address: `${scene}/beats` });
  assert.deepEqual(beats.node, { address: `${scene}/beats`, kind: 'collection', type: 'beat', count: 4 });
  assert.deepEqual(beats.entries[0].fields, {
    text: 'Algernon prizes the expression of his piano playing over accuracy; Lane refuses to judge it.',
  });
  assert.equal(beats.entries[0].preview, undefined);
  const characters: any = session.outline({ address: 'script/characters', limit: 1 });
  assert.deepEqual([characters.entries[0].title, characters.entries[0].fields], ['John Worthing, J.P.',
    { description: 'Known as Jack in the country and Ernest in town; Cecily Cardew\'s guardian.' }]);
  const script: any = session.outline({ address: 'script', depth: 2, limit: 200 });
  const types = new Set(script.entries.map((entry: any) => `${entry.depth}:${entry.type}`));
  assert.deepEqual([...types].sort(), ['1:act', '1:character', '2:scene']);
  assert.equal(script.entries.length, 9 + 3 + 31);
  rejectsWith('wrong_kind', () => session.outline({ address: `${scene}/text` }));
});

test('read summarizes a node and returns numbered text lines with continuation', async () => {
  const session = await open();
  const summary: any = session.read({ address: scene });
  assert.equal(summary.fields.title, 'I.1 - Cucumber Sandwiches and Marriage');
  assert.deepEqual({ ...summary.fields.text, preview: undefined }, {
    address: `${scene}/text`, lineCount: 73, preview: undefined,
  });
  assert.match(summary.fields.text.preview, /^Morning-room in Algernon’s flat/);
  assert.deepEqual(summary.children.beats, { address: `${scene}/beats`, kind: 'collection', type: 'beat', count: 4 });
  assert.equal(summary.position, 1);
  assert.equal(summary.annotations, undefined, 'empty annotations are omitted');
  assert.equal((session.read({ address: 'script/acts/act-ii/scenes' }) as any).entries[2].position, 3);

  const part: any = session.read({ address: `${scene}/text`, lines: { from: 8, to: 12 } });
  assert.deepEqual(part.lines, [
    [8, 'ALGERNON.'], [9, 'Did you hear what I was playing, Lane?'], [10, ''], [11, 'LANE.'],
    [12, 'I didn’t think it polite to listen, sir.'],
  ]);
  assert.deepEqual({ ...part.truncation, next: undefined },
    { truncated: true, reason: 'lines', returned: 5, total: 73, next: undefined });
  const next: any = session.more({ cursor: part.truncation.next });
  assert.deepEqual(next.lines.map(([line]: [number]) => line), [13, 14, 15, 16, 17]);

  const whole: any = session.read({ address: `${scene}/text` });
  assert.equal(whole.lines.length, 73);
  assert.deepEqual(whole.truncation, { truncated: false, returned: 73, total: 73 });
  assert.deepEqual((session.read({ address: 'transcript' }) as any).node, { address: 'transcript', kind: 'collection', count: 0 });
  assert.equal((session.read({ address: 'script/acts' }) as any).entries.length, 3);
});

test('read rejects lines outside a text field or its range', async () => {
  const session = await open();
  rejectsWith('invalid_argument', () => session.read({ address: scene, lines: { from: 1, to: 2 } }));
  assert.throws(() => session.read({ address: `${scene}/text`, lines: { from: 0, to: 2 } }),
    { message: 'lines.from must be a positive integer.' });
  rejectsWith('invalid_argument', () => session.read({ address: `${scene}/text`, lines: { from: 74, to: 80 } }));
  rejectsWith('invalid_argument', () => session.read({ address: `${scene}/text`, lines: { from: 5, to: 2 } }));
});

test('search returns literal matches with excerpts, coverage, and paging', async () => {
  const session = await open();
  const polite: any = session.search({ query: 'polite', scope: 'script/acts/act-i', limit: 20 });
  assert.deepEqual(polite.matches, [{
    address: `${scene}/text`, line: 12, range: [331, 337],
    before: 'LANE.\nI didn’t think it ', match: 'polite', after: ' to listen, sir.\n',
  }]);
  // Act title, 10 scene titles and texts, and 43 beat texts.
  assert.deepEqual(polite.coverage, { scope: 'script/acts/act-i', fields: 1 + 10 * 2 + 43 });
  assert.deepEqual(polite.truncation, { truncated: false, returned: 1, total: 1 });

  const sir: any = session.search({ query: 'sir.', scope: `${scene}/text`, limit: 5 });
  assert.deepEqual({ ...sir.truncation, next: undefined },
    { truncated: true, reason: 'limit', returned: 5, total: 6, next: undefined });
  const last: any = session.more({ cursor: sir.truncation.next });
  assert.equal(last.matches.length, 1);
  assert.equal((session.search({ query: 'Polite', scope: scene }) as any).matches.length, 0);
  rejectsWith('invalid_argument', () => session.search({ query: '' }));
  rejectsWith('invalid_argument', () => session.search({ query: '\u200B' }));
});

test('search filters by node type and field, and summarizes matches by field', async () => {
  const session = await open();
  const all: any = session.search({ query: 'Ernest', scope: 'script/acts/act-ii', summary: true, limit: 200 });
  assert.equal(all.totalMatches, 58);
  assert.equal(all.matches, undefined);
  const sceneText: any = session.search({
    query: 'Ernest', scope: 'script/acts/act-ii', types: ['scene'], fields: ['text'], summary: true, limit: 200,
  });
  assert.equal(sceneText.totalMatches, 44);
  assert.deepEqual(sceneText.coverage, {
    scope: 'script/acts/act-ii', filters: { types: ['scene'], fields: ['text'] }, fields: 14,
  });
  assert.deepEqual(sceneText.groups[0], { address: 'script/acts/act-ii/scenes/ii-3-a-card-from-ernest-worthing/text',
    count: 3, firstLine: 8 });
  const titles: any = session.search({ query: 'Ernest', types: ['scene'], fields: ['title'] });
  assert.equal(titles.matches.length, 7);
  rejectsWith('invalid_argument', () => session.search({ query: 'x', types: ['chapter'] }));
  rejectsWith('invalid_argument', () => session.search({ query: 'x', fields: [] }));
});

test('errors suggest how to recover', async () => {
  const session = await open();
  const lines: any = await session.invoke('read', { address: scene, lines: { from: 1, to: 2 } });
  assert.deepEqual(lines.error.textFields, [`${scene}/title`, `${scene}/text`]);
  const guessed: any = await session.invoke('read', { address: 'script/acts/act-i/scenes/cucumber-sandwiches' });
  assert.equal(guessed.error.parent, 'script/acts/act-i/scenes');
  assert.equal(guessed.error.suggestions[0], 'i-1-cucumber-sandwiches-and-marriage');
  assert.deepEqual((await session.invoke('read', { address: 'script/act' }) as any).error.suggestions,
    ['title', 'subtitle', 'author', 'characters', 'acts']);
});

test('truncated is true exactly when more follows, and continuation pages report their offset', async () => {
  const session = await open();
  const first: any = session.search({ query: 'sir.', scope: `${scene}/text`, limit: 5 });
  assert.deepEqual({ ...first.truncation, next: undefined },
    { truncated: true, reason: 'limit', returned: 5, total: 6, next: undefined });
  assert.deepEqual((await session.more({ cursor: first.truncation.next })).truncation,
    { truncated: false, returned: 1, total: 6, offset: 5 });
  assert.deepEqual((session.read({ address: `${scene}/text`, lines: { from: 69, to: 80 } }) as any).truncation,
    { truncated: false, returned: 5, total: 73 });
  assert.equal((session.read({ address: `${scene}/text`, lines: { from: 1, to: 5 } }) as any).truncation.truncated, true);
});

test('search can ignore case and match whole words', async () => {
  const session = await open();
  const handBag = 'script/acts/act-i/scenes/i-6-the-hand-bag-interview/text';
  assert.equal((session.search({ query: 'lose', scope: handBag, summary: true }) as any).totalMatches > 1, true);
  const whole: any = session.search({ query: 'lose', scope: handBag, wholeWord: true });
  assert.deepEqual(whole.matches.map((match: any) => match.line), [112, 113]);
  const cue: any = session.search({ query: 'lady bracknell.', caseSensitive: false, types: ['scene'], fields: ['text'],
    summary: true, limit: 1 });
  assert.deepEqual(cue.groups[0].address, 'script/acts/act-i/scenes/i-3-tea-with-lady-bracknell/text');
  rejectsWith('invalid_argument', () => session.search({ query: 'x', wholeWord: 'yes' as never }));
});

test('outline on a field names the owning node', async () => {
  const session = await open();
  const error: any = await session.invoke('outline', { address: `${scene}/text` });
  assert.deepEqual([error.error.code, error.error.node], ['wrong_kind', scene]);
});

test('search matches typed quotes and wrapped phrases and reports the exact text', async () => {
  const session = await open();
  const quote: any = session.search({ query: "I didn't think it polite" });
  assert.deepEqual(quote.matches.map((match: any) => [match.address, match.line, match.match]),
    [[`${scene}/text`, 12, 'I didn’t think it polite']]);
  const wrapped: any = session.search({ query: 'She and Jack blow kisses' });
  assert.deepEqual(wrapped.matches.map((match: any) => [match.line, match.match, match.after]),
    [[30, 'She and Jack\nblow kisses', ' to each other behind Lady Bracknell’s b']]);
});

test('describe lists types and a type\'s fields in presentation order', async () => {
  const session = await open();
  assert.deepEqual((session.describe() as any).types,
    ['play', 'script', 'act', 'scene', 'beat', 'character', 'annotation']);
  const described: any = session.describe({ type: 'scene' });
  assert.deepEqual(described.fields, [
    { name: 'title', kind: 'text' }, { name: 'text', kind: 'text' },
    { name: 'beats', kind: 'collection', type: 'beat' },
  ]);
  rejectsWith('invalid_argument', () => session.describe({ type: 'chapter' }));
});

test('a play can be as small as a title, or hold kinds of node that have no guide', () => {
  const node = (more: object) => ({ $id: randomUUID(), ...more });
  const open = (more: object) => new ProjectSession(fromFiles({ document: { $format: projectFormat, ...node(more) }, files: new Map() }));
  assert.deepEqual((open({ title: 'Tea' }).read({ address: '' }) as any).fields, { title: 'Tea' });

  const session = open({
    priority: 1,
    research: [
      node({ $slug: 'tea', $type: 'article', title: 'On tea', rating: 4, checked: true }),
      node({ $slug: 'scraps', children: [node({ $slug: 'one', text: 'Lane keeps the bill.' })] }),
    ],
  });
  const { node: list, entries }: any = session.outline({ address: 'research', depth: 2 });
  assert.deepEqual(list, { address: 'research', kind: 'collection', count: 2 }, 'nodes of several types have none in common');
  assert.deepEqual(entries.map(({ address, type, title, fields, childCount }: any) => ({ address, type, title, fields, childCount })), [
    { address: 'research/tea', type: 'article', title: 'On tea', fields: { checked: true, rating: 4 }, childCount: undefined },
    { address: 'research/scraps', type: undefined, title: undefined, fields: undefined, childCount: { children: 1 } },
    { address: 'research/scraps/children/one', type: undefined, title: undefined, fields: { text: 'Lane keeps the bill.' }, childCount: undefined },
  ]);
  const found = (types?: string[]) => (session.search({ query: 'tea', ...(types ? { types } : {}) }) as any).matches.map(({ address }: any) => address);
  assert.deepEqual([found(), found(['article']), found(['scene'])], [['research/tea/title'], ['research/tea/title'], []]);
  rejectsWith('invalid_argument', () => session.search({ query: 'tea', types: ['chapter'] }));
  rejectsWith('wrong_kind', () => session.search({ query: 'tea', scope: 'priority' }));
  assert((session.describe() as any).types.includes('article'));
  assert.throws(() => session.describe({ type: 'article' }), /no guide for article/);
});

test('revisions and cursors are checked', async () => {
  const session = await open();
  assert.match(session.revision, /^[0-9a-f]{8}\.1$/);
  assert.equal((session.read({ address: scene, revision: session.revision }) as any).$id,
    '25c96788-3df6-4aa7-a532-ccc5064303e8');
  const stale = session.revision.replace(/\.1$/, '.0');
  rejectsWith('stale_revision', () => session.read({ address: scene, revision: stale }));
  rejectsWith('unsupported', () => session.read({ address: scene, revision: 'HEAD' }));
  rejectsWith('invalid_cursor', () => session.more({ cursor: 'c-unknown' }));
  const other = await open();
  const cursor = (other.outline({ address: 'script/acts/act-i', limit: 1 }) as any).truncation.next;
  rejectsWith('invalid_cursor', () => session.more({ cursor }));
});

test('invoke validates tools and arguments and returns the contract error shape', async () => {
  const session = await open();
  const unknown: any = await session.invoke('outline', { address: scene, offset: 2 });
  assert.deepEqual(Object.keys(unknown.error).slice(0, 2), ['code', 'message']);
  assert.deepEqual(unknown, {
    error: {
      code: 'invalid_argument', message: 'Unknown argument(s) for outline: offset.',
      allowed: ['address', 'depth', 'limit', 'ids', 'revision'],
    },
    revision: session.revision,
  });
  assert.deepEqual(await session.invoke('read', { address: 'script/acts/act-iv' }), {
    error: {
      code: 'not_found', message: 'No act at script/acts/act-iv', address: 'script/acts/act-iv',
      parent: 'script/acts', suggestions: ['act-i', 'act-ii', 'act-iii'],
    },
    revision: session.revision,
  });
  assert.equal((await session.invoke('edit', {}) as any).error.code, 'unsupported');
  assert.equal((await session.invoke('constructor', {}) as any).error.code, 'unsupported');
  assert.equal((await session.invoke('read', { address: scene }) as any).type, 'scene');
});

test('a session can edit a project that is kept only in memory', async () => {
  const saved: { before: ProjectModel; after: ProjectModel }[] = [];
  const session = new ProjectSession(await loadProject(fs.promises, fixture), {
    save: async (before, after) => { saved.push({ before, after }); },
  });
  const retitle = (title: string, dryRun = false) =>
    session.edit({ revision: session.revision, operations: [{ op: 'retitle', node: scene, title }], dryRun });
  const start = session.model;
  await retitle('Tea');
  assert.equal(saved.length, 1);
  assert.equal(saved[0]!.before, start);
  assert.equal(saved[0]!.after, session.model);
  const title = '25c96788-3df6-4aa7-a532-ccc5064303e8/title';
  assert.equal(session.model.texts.get(title), 'Tea', 'the text keeps its ID');
  assert.equal(start.texts.get(title), 'I.1 - Cucumber Sandwiches and Marriage', 'the old model is untouched');
  assert.equal((session.read({ address: scene }) as any).fields.title, 'Tea');

  await retitle('Tea');
  await retitle('Cake', true);
  assert.equal(saved.length, 1, 'nothing to save after no change or a dry run');
  for (const [tool, args] of [['changes', { from: 'HEAD' }], ['status', {}], ['history', {}], ['commit', { summary: 'Tea' }]] as const) {
    const refused: any = await session.invoke(tool, args);
    assert.deepEqual([refused.error.code, refused.error.message], ['unsupported', 'This session has no history.'], tool);
  }
});

test('if an edit cannot be saved, the session keeps the project as it was', async () => {
  let full = true;
  const session = new ProjectSession(await loadProject(fs.promises, fixture), {
    save: async () => { if (full) throw new Error('The disk is full.'); },
  });
  const { model, revision } = session;
  const retitle = () => session.edit({ revision, operations: [{ op: 'retitle', node: scene, title: 'Tea' }] });
  await assert.rejects(retitle(), /disk is full/);
  assert.equal(session.model, model);
  assert.equal(session.revision, revision);
  full = false;
  await retitle();
  assert.equal((session.read({ address: scene }) as any).fields.title, 'Tea');
});
