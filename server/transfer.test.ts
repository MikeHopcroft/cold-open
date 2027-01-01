import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { promises } from 'node:fs';
import * as fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { applyBatch } from '../core/edit.ts';
import { loadProject, projectFiles } from '../core/files.ts';
import { ProjectError, projectFormat, resolveAddress } from '../core/project.ts';
import type { ProjectModel } from '../core/project.ts';
import { edit, save, storedDocument } from '../tests/support/drafts.ts';
import { LocalPostgres } from '../dev/postgres.ts';
import { Database } from './database.ts';
import { loadDraft } from './drafts.ts';
import { createPerson, listProjects } from './projects.ts';
import { exportProject, importProject } from './transfer.ts';
import { listVersions, readVersion } from './versions.ts';

const earnest = fileURLToPath(new URL('../fixtures/earnest', import.meta.url));
const program = fileURLToPath(new URL('transfer.ts', import.meta.url));
const scene = 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage';
const polite = 'I didn’t think it polite to listen, sir.';

let postgres: LocalPostgres;
let database: Database;
before(async () => {
  postgres = await LocalPostgres.create();
  database = new Database(postgres.url);
  await database.migrate();
});
after(async () => {
  await database.close();
  await postgres.remove();
});

async function folder(t: TestContext): Promise<string> {
  const path = await fs.mkdtemp(join(tmpdir(), 'cold-open-transfer-'));
  t.after(() => fs.rm(path, { recursive: true, force: true }));
  return path;
}

/** Every file in a folder, byte for byte. */
async function contents(path: string): Promise<Map<string, string>> {
  const entries = await fs.readdir(path, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => join(entry.parentPath, entry.name)).sort();
  return new Map(await Promise.all(files.map(async (file) => [file.slice(path.length + 1), (await fs.readFile(file)).toString('hex')] as const)));
}

async function write(path: string, model: ProjectModel): Promise<string> {
  for (const [file, text] of projectFiles(model)) {
    await fs.mkdir(dirname(join(path, file)), { recursive: true });
    await fs.writeFile(join(path, file), text);
  }
  return path;
}

/** Runs the command as someone would. */
function run(...args: string[]): Promise<{ code: number; output: string }> {
  return new Promise((done) => {
    execFile(process.execPath, [program, ...args], { env: { ...process.env, DATABASE_URL: postgres.url } },
      (error, stdout, stderr) => done({ code: error ? Number(error.code) : 0, output: stdout + stderr }));
  });
}

test('Earnest comes back out exactly as it went in', async (t) => {
  const out = join(await folder(t), 'new', 'earnest');
  const imported = await run('import', earnest, '--owner', 'Ana');
  assert.equal(imported.code, 0, imported.output);
  const draft = /^Imported "earnest" as draft ([0-9a-f-]{36})\.\n$/.exec(imported.output)![1]!;
  const exported = await run('export', draft, out);
  assert.equal(exported.code, 0, exported.output);
  assert.deepEqual(await contents(out), await contents(earnest));
  const versions = await listVersions(database, draft);
  assert.deepEqual(versions.map(({ reason }) => reason), ['created'], 'nothing had changed, so no version was needed');
  assert.match(exported.output, new RegExp(versions[0]!.id));

  assert.match((await run('list')).output, new RegExp(`^${draft}  \\d{4}-\\d\\d-\\d\\d  earnest$`, 'm'));
  await run('import', out, '--owner', 'Ana', '--name', 'Another');
  const projects = await listProjects(database);
  assert.deepEqual(projects.map(({ project }) => project), ['Another', 'earnest'], 'the same folder again is another project');
  const { rows } = await database.pool.query('select from person where name = $1', ['Ana']);
  assert.equal(rows.length, 1);
});

test('a play with only a title, and kinds of node that have no guide, come back out as they went in', async (t) => {
  const path = await folder(t);
  const owner = await createPerson(database, 'Flo');
  const play = applyBatch({
    document: { $format: projectFormat, $type: 'play', $id: randomUUID(), title: { $text: 'title' } }, texts: new Map([['title', 'Tea']]),
  }, [{ op: 'annotate', field: 'title', slug: 'name', body: 'Name?' }]).model;
  const full = applyBatch(play, [{
    op: 'addField', field: 'research', value: [{ $slug: 'tea', $type: 'article', text: 'Two\nlines', rating: 4, checked: false, children: [{ $slug: 'empty' }] }],
  }]).model;
  for (const [name, model] of [['title', play], ['full', full]] as const) {
    const { draft } = await importProject(database, await write(join(path, name), model), name, owner);
    await exportProject(database, draft, join(path, `${name}-out`));
    const [before, after] = [await loadProject(fs, join(path, name)), await loadProject(fs, join(path, `${name}-out`))];
    assert.deepEqual({ ...after.document, annotations: [] }, { ...before.document, annotations: [] });
    assert.equal((resolveAddress(after, 'annotations/name/body') as any).text, 'Name?');
  }
});

test('notes stay on their words, and those without a text are reported', async (t) => {
  const path = await folder(t);
  const act = 'script/acts/act-i/scenes/i-5-an-engagement-overruled';
  const { model } = applyBatch(applyBatch(await loadProject(fs, earnest), [
    { op: 'annotate', field: `${scene}/text`, slug: 'stiff', body: 'Too *stiff*?\n\nOr is it?', find: polite },
    { op: 'annotate', field: `${scene}/title`, slug: 'title', body: 'Shorter.' },
    { op: 'annotate', field: `${scene}/beats/algernon-prizes-the-expression-of-his-piano-playing/text`, slug: 'beat', body: '🎭' },
    { op: 'annotate', field: `${act}/text`, slug: 'gone', body: 'On a scene that goes.', find: 'Gwendolen, the carriage!' },
  ]).model, [
    { op: 'replaceText', field: `${scene}/text`, find: 'polite to', replace: 'proper to' },
    { op: 'setField', field: `${scene}/title`, value: 'Tea' },
    { op: 'setField', field: 'annotations/beat/resolved', value: true },
    { op: 'remove', node: act },
  ]);
  const owner = await createPerson(database, 'Ben');
  const { draft, lost } = await importProject(database, await write(join(path, 'in'), model), 'Noted', owner);
  assert.deepEqual(lost, [{ note: 'On a scene that goes.', quote: 'Gwendolen, the carriage!', path: `${act}/text` }]);

  const id = (await listVersions(database, draft))[0]!.id;
  const { texts, annotations } = await readVersion(database.pool, draft, id);
  const shown = new Map(annotations.map(({ body, author, text, range, quote, resolved }) =>
    [texts.get(body), [author, range && texts.get(text)!.slice(range.from, range.to), quote, resolved]]));
  assert.deepEqual(shown, new Map<string | undefined, unknown[]>([
    ['Too *stiff*?\n\nOr is it?', [owner, polite.replace('polite', 'proper'), polite, false]],
    ['Shorter.', [owner, null, 'I.1 - Cucumber Sandwiches and Marriage', false]],
    ['🎭', [owner, shown.get('🎭')![2], shown.get('🎭')![2], true]],
  ]));

  // The core can read what comes out, and agrees about every note.
  await exportProject(database, draft, join(path, 'out'));
  const back = await loadProject(fs, join(path, 'out'));
  assert.deepEqual(back.document.script, model.document.script);
  const note = (from: ProjectModel, slug: string): any => (resolveAddress(from, `annotations/${slug}`) as any).value;
  for (const [before_, after_] of [['stiff', 'too-stiff-or-is-it'], ['title', 'shorter'], ['beat', 'note']] as const) {
    const [was, is] = [note(model, before_), note(back, after_)];
    // Files have no text IDs, and drafts have no slugs for notes.
    const { $slug: _, source, body, ...rest } = is;
    const { $slug: __, source: original, body: wrote, ...wanted } = was;
    assert.deepEqual(rest, wanted);
    assert.equal(back.texts.get(body.$text), model.texts.get(wrote.$text));
    const words = (from: ProjectModel, { text, from: start, to }: any) => from.texts.get(text.$text)!.slice(start, to);
    assert.equal(words(back, source), words(model, original));
  }
  // Two notes that say the same get different slugs.
  const twins = applyBatch(model, ['one', 'two'].map((slug) => ({ op: 'annotate', field: `${scene}/text`, slug, body: 'Same.' }))).model;
  const { draft: same } = await importProject(database, await write(join(path, 'twins'), twins), 'Twins', owner);
  await exportProject(database, same, join(path, 'twins-out'));
  const slugs = ((await loadProject(fs, join(path, 'twins-out'))).document.annotations as any[]).map(({ $slug }) => $slug);
  assert.deepEqual(slugs.filter((slug) => slug.startsWith('same')).sort(), ['same', 'same-2']);

  // From here on nothing changes, however often it goes round.
  const again = await importProject(database, join(path, 'out'), 'Again', owner);
  assert.deepEqual(again.lost, []);
  await exportProject(database, again.draft, join(path, 'twice'));
  assert.deepEqual(await contents(join(path, 'twice')), await contents(join(path, 'out')));
});

test('an export is the draft as it is now, or an earlier version', async (t) => {
  const path = await folder(t);
  const owner = await createPerson(database, 'Cy');
  const { draft } = await importProject(database, earnest, 'Changing', owner);
  const [first] = await listVersions(database, draft);
  const document = await storedDocument(database, draft);
  const { tree } = await loadDraft(database, draft);
  const title: string = (tree as any).script.title.$text;
  await save(database, draft, owner, edit(document, () => document.getText(title).insert(0, 'Not ')));
  const now = await exportProject(database, draft, join(path, 'now'));
  assert.equal((await listVersions(database, draft)).at(-1)!.reason, 'exporting');
  assert.equal((await listVersions(database, draft)).at(-1)!.id, now);
  await exportProject(database, draft, join(path, 'then'), first!.id);
  const read = async (name: string) => (resolveAddress(await loadProject(fs, join(path, name)), 'script/title') as any).text;
  assert.deepEqual([await read('now'), await read('then')], ['Not The Importance of Being Earnest', 'The Importance of Being Earnest']);
  assert.deepEqual(await contents(join(path, 'then')), await contents(earnest));
});

test('an export that stops halfway cannot be imported', async (t) => {
  const path = await folder(t);
  const owner = await createPerson(database, 'Eve');
  const { draft } = await importProject(database, earnest, 'Interrupted', owner);
  const { writeFile } = promises;
  for (const allowed of [3, 30]) {
    let written = 0;
    const mock = t.mock.method(promises, 'writeFile', (...args: Parameters<typeof writeFile>) => {
      if (written++ === allowed) throw new Error('The disk is full.');
      return writeFile(...args);
    });
    syncBuiltinESMExports();
    await assert.rejects(exportProject(database, draft, join(path, `out-${allowed}`)), /disk is full/);
    mock.mock.restore();
    syncBuiltinESMExports();
    assert.equal((await contents(join(path, `out-${allowed}`))).size, allowed);
    await assert.rejects(importProject(database, join(path, `out-${allowed}`), 'Half', owner), /project\.json/);
  }
});

test('nothing is overwritten, and a project that is not valid leaves nothing behind', async (t) => {
  const path = await folder(t);
  const owner = await createPerson(database, 'Di');
  const { draft } = await importProject(database, earnest, 'Kept', owner);
  const count = async () => (await listProjects(database)).length;
  const before_ = await count();
  await fs.writeFile(join(path, 'mine.txt'), 'Mine.');
  await assert.rejects(exportProject(database, draft, path), /not empty/);
  assert.deepEqual(await fs.readdir(path), ['mine.txt']);
  assert.equal((await listVersions(database, draft)).length, 1);

  const model = await loadProject(fs, earnest);
  const broken = structuredClone(model) as { document: any; texts: Map<string, string> };
  broken.document.script.acts[0].$slug = 'Act One';
  const bad = await write(join(path, 'bad'), broken);
  await assert.rejects(importProject(database, bad, 'Bad', owner), ProjectError);
  const { code, output } = await run('import', bad, '--owner', 'Di');
  assert.equal(code, 1);
  assert.match(output, /problem.*\n- script\/acts: Invalid slug "Act One"/);
  assert.equal((await run('import', join(path, 'nowhere'), '--owner', 'Di')).code, 1);
  assert.equal(await count(), before_);

  for (const args of [[], ['import', earnest], ['export', draft], ['list', 'more']]) {
    const wrong = await run(...args);
    assert.equal(wrong.code, 1);
    assert.match(wrong.output, /^Usage/);
  }
});
