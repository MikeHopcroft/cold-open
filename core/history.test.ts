import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import git from 'isomorphic-git';
import { memfs } from 'memfs';
import { openRepository, spikeAuthor } from './git-storage.ts';
import { projectFormat, sameProject } from './project.ts';
import type { Schema } from './project.ts';
import { serializeProject } from './serialize.ts';
import { ProjectSession } from './session.ts';
import type { JournalFilesystem } from './journal.ts';
import { cleanupWorkspace, createFixtureRepository } from '../tests/support/workspace.ts';
import type { WorkspaceFilesystem } from '../tests/support/workspace.ts';

const scene = 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage';
const other = 'script/acts/act-i/scenes/i-5-an-engagement-overruled';
const polite = 'I didn’t think it polite to listen, sir.';

async function workspace(t: TestContext, backend: 'disk' | 'memory' = 'memory') {
  const filesystem = (backend === 'disk' ? fs : memfs().fs) as unknown as WorkspaceFilesystem;
  const temporaryRoot = backend === 'disk' ? tmpdir() : join(tmpdir(), `cold-open-history-${randomUUID()}`);
  if (backend === 'memory') await filesystem.promises.mkdir(temporaryRoot, { recursive: true });
  const { workspace } = await createFixtureRepository({ fs: filesystem, temporaryRoot });
  t.diagnostic(`${backend} workspace: ${workspace.directory}`);
  const dir = workspace.repositoryDirectory;
  const journal = backend === 'memory' ? { unlinkBeforeReplace: true } : {};
  const session = await openRepository(filesystem, dir, { journal });
  return { fs: filesystem, dir, session, cleanup: () => cleanupWorkspace(workspace) };
}

async function edit(session: ProjectSession, operations: unknown[]): Promise<void> {
  const result: any = await session.invoke('edit', { revision: session.revision, operations });
  assert.equal(result.error, undefined, JSON.stringify(result.error));
}

for (const backend of ['disk', 'memory'] as const) {
  test(`${backend}: status, changes, and commit follow the working copy`, async (t) => {
    const { fs: filesystem, dir, session, cleanup } = await workspace(t, backend);
    const clean: any = await session.invoke('status');
    assert.equal(clean.uncommitted, 0);
    assert.equal(clean.kinds, undefined);
    assert.deepEqual(await session.invoke('commit', { summary: 'Nothing' }),
      { revision: session.revision, commit: null, notes: ['Nothing to commit.'] });

    await edit(session, [
      { op: 'replaceText', field: `${scene}/text`, find: polite, replace: polite.replace('polite', 'proper') },
      { op: 'retitle', node: other, title: 'An engagement forbidden' },
    ]);
    const dirty: any = await session.invoke('status');
    assert.equal(dirty.uncommitted, 2);
    assert.deepEqual(dirty.kinds, { textEdited: 1, fieldChanged: 1 });
    const pending: any = await session.invoke('changes', { from: 'HEAD' });
    assert.match(pending.from, /^HEAD \([0-9a-f]{40}\)$/);
    assert.equal(pending.to, 'working');
    assert.deepEqual(pending.changes.map((change: any) => [change.kind, change.address]), [
      ['textEdited', `${scene}/text`],
      ['fieldChanged', `${other}/title`],
    ]);
    assert.match(pending.changes[0].diff, /^\+I didn’t think it proper to listen, sir\.$/m);
    const scoped: any = await session.invoke('changes', { from: 'HEAD', scope: other });
    assert.deepEqual(scoped.changes.map((change: any) => change.to), ['An engagement forbidden']);
    const field: any = await session.invoke('changes', { from: 'HEAD', scope: `${scene}/text` });
    assert.deepEqual(field.changes.map((change: any) => change.address), [`${scene}/text`]);

    const before = session.revision;
    const committed: any = await session.invoke('commit', { summary: 'Lane is proper; the engagement is forbidden' });
    assert.match(committed.commit, /^[0-9a-f]{40}$/);
    assert.notEqual(committed.revision, before, 'HEAD moved, so the revision advances');
    assert.equal((await session.invoke('status') as any).uncommitted, 0);
    const [entry] = await git.log({ fs: filesystem, dir, depth: 1 });
    assert.equal(entry!.commit.message.trim(), 'Lane is proper; the engagement is forbidden');
    assert.equal(entry!.commit.author.email, spikeAuthor.email);
    const matrix = await git.statusMatrix({ fs: filesystem, dir });
    assert.deepEqual(matrix.filter(([, head, workdir, stage]) => head !== 1 || workdir !== 1 || stage !== 1), []);

    const since: any = await session.invoke('changes', { from: committed.parent, to: committed.commit.slice(0, 7) });
    assert.equal(since.changes.length, 2);
    await cleanup();
  });
}

test('a project with its own schema is opened, saved, and compared with its history by that schema', async (t) => {
  const { fs: filesystem, dir: fixture, cleanup } = await workspace(t);
  const dir = join(fixture, '..', 'beats');
  const schema: Schema = {
    root: 'draft',
    types: { draft: { beats: { kind: 'collection', type: 'beat' } }, beat: { text: { kind: 'text' } } },
  };
  const options = { schema, journal: { unlinkBeforeReplace: true } };
  const beat = (slug: string, text: unknown) => ({ $id: randomUUID(), $slug: slug, text });
  const long = beat('arrival', { $file: 'text.txt' });
  const folder = join(dir, 'files', long.$id.slice(0, 2), long.$id);
  await filesystem.promises.mkdir(folder, { recursive: true });
  await filesystem.promises.writeFile(join(folder, 'text.txt'), 'Jack arrives.\nHe is Ernest.');
  await filesystem.promises.writeFile(join(dir, 'project.json'), serializeProject({
    $format: projectFormat, $id: randomUUID(), beats: [beat('opening', 'Lane arranges tea.'), long],
  }));
  await git.init({ fs: filesystem, dir, defaultBranch: 'main' });
  await git.add({ fs: filesystem, dir, filepath: '.' });
  await git.commit({ fs: filesystem, dir, message: 'Start', author: spikeAuthor });
  const session = await openRepository(filesystem, dir, options);

  await edit(session, [
    { op: 'replaceText', field: 'beats/opening/text', find: 'tea', replace: 'sandwiches' },
    { op: 'replaceText', field: 'beats/arrival/text', find: 'Ernest', replace: 'Jack' },
  ]);
  const reopened = await openRepository(filesystem, dir, options);
  assert(sameProject(reopened.model, session.model));
  const { changes }: any = await reopened.invoke('changes', { from: 'HEAD' });
  assert.deepEqual(changes.map((change: any) => change.address), ['beats/opening/text', 'beats/arrival/text']);
  await cleanup();
});

test('history lists commits newest first and filters them by node or field, following renames', async (t) => {
  const { session, cleanup } = await workspace(t);
  await edit(session, [{ op: 'replaceText', field: `${scene}/text`, find: polite, replace: 'Quiet.' }]);
  await session.invoke('commit', { summary: 'Edit I.1' });
  await edit(session, [{ op: 'retitle', node: other, title: 'An engagement forbidden' }]);
  await session.invoke('commit', { summary: 'Retitle I.5' });

  const all: any = await session.invoke('history', {});
  assert.deepEqual(all.commits.map((entry: any) => entry.summary).slice(0, 2), ['Retitle I.5', 'Edit I.1']);
  assert.equal(all.commits.at(-1).parent, null);

  const sceneHistory: any = await session.invoke('history', { address: scene });
  assert.deepEqual(sceneHistory.commits.map((entry: any) => [entry.summary, entry.changes ?? 'initial']),
    [['Edit I.1', 1], [all.commits.at(-1).summary, 'initial']]);
  const titleHistory: any = await session.invoke('history', { address: `${other}/title` });
  assert.deepEqual(titleHistory.commits.map((entry: any) => entry.summary).slice(0, 1), ['Retitle I.5']);

  const page: any = await session.invoke('history', { limit: 1 });
  assert.equal(page.truncation.truncated, true);
  const next: any = await session.invoke('more', { cursor: page.truncation.next });
  assert.equal(next.commits[0].summary, 'Edit I.1');
  await cleanup();
});

test('history tools report unknown commits and read-only sessions in the error shape', async (t) => {
  const { fs: filesystem, dir, session, cleanup } = await workspace(t);
  const missing: any = await session.invoke('changes', { from: 'deadbeef' });
  assert.equal(missing.error.code, 'not_found');
  const blank: any = await session.invoke('commit', { summary: '  ' });
  assert.equal(blank.error.code, 'invalid_argument');
  const readOnly = await ProjectSession.open(filesystem.promises, dir);
  assert.equal((await readOnly.invoke('status') as any).error.code, 'unsupported');
  await cleanup();
});
