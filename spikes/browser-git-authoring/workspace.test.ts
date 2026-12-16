import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import git from 'isomorphic-git';
import { cleanupWorkspace, createFixtureRepository } from './workspace.ts';

const fixture = fileURLToPath(new URL('./fixture', import.meta.url));
const markerName = '.cold-open-workspace-owner';

async function create(t: TestContext) {
  const result = await createFixtureRepository();
  t.diagnostic(`Workspace retained if test fails: ${result.workspace.directory}`);
  return result;
}

async function assertFixture(dir: string, source = fixture): Promise<void> {
  for (const name of await fs.promises.readdir(source)) {
    const path = join(source, name);
    const destination = join(dir, relative(fixture, path));
    if ((await fs.promises.lstat(path)).isDirectory()) await assertFixture(dir, path);
    else assert.deepEqual(await fs.promises.readFile(destination), await fs.promises.readFile(path));
  }
}

test('fresh repositories preserve all fixture bytes and have an independent clean initial commit', async (t) => {
  const first = await create(t);
  const second = await create(t);
  assert.notEqual(first.workspace.directory, second.workspace.directory);
  assert.equal(first.initialCommit, second.initialCommit, 'Fixed fixture and identity produce a reproducible snapshot.');
  for (const { workspace, initialCommit } of [first, second]) {
    const dir = workspace.repositoryDirectory;
    await assertFixture(dir);
    assert.equal(await git.currentBranch({ fs, dir }), 'main');
    const files = await git.listFiles({ fs, dir });
    assert.equal(files.length, 32);
    assert(!files.some((file) => file.includes(markerName)));
    const commit = await git.readCommit({ fs, dir, oid: initialCommit });
    assert.deepEqual(commit.commit.parent, []);
    assert.equal(commit.commit.author.email, 'spike@example.invalid');
    for (const [, head, workdir, stage] of await git.statusMatrix({ fs, dir })) {
      assert.deepEqual([head, workdir, stage], [1, 1, 1]);
    }
  }
  await fs.promises.writeFile(join(first.workspace.repositoryDirectory, 'project.json'), 'changed');
  await assertFixture(second.workspace.repositoryDirectory);
  await cleanupWorkspace(first.workspace);
  await assert.rejects(fs.promises.lstat(first.workspace.directory), { code: 'ENOENT' });
  await cleanupWorkspace(second.workspace);
  await assert.rejects(cleanupWorkspace(first.workspace), /original owned workspace handle/);
});

test('cleanup rejects fabricated handles including roots, blank paths, and checkout paths', async () => {
  const checkout = fileURLToPath(new URL('../../', import.meta.url));
  for (const directory of ['', sep, checkout, join(checkout, '..')]) {
    await assert.rejects(cleanupWorkspace({ directory, repositoryDirectory: join(directory, 'repo') }),
      /original owned workspace handle/);
  }
});

test('cleanup rejects copied handles and changed or missing ownership markers without deleting content', async (t) => {
  const { workspace } = await create(t);
  await assert.rejects(cleanupWorkspace({ ...workspace }), /original owned workspace handle/);
  const marker = join(workspace.directory, markerName);
  const token = await fs.promises.readFile(marker);
  await fs.promises.writeFile(marker, 'not-the-allocation-token');
  await assert.rejects(cleanupWorkspace(workspace), /ownership marker mismatch/);
  await assertFixture(workspace.repositoryDirectory);
  await fs.promises.unlink(marker);
  await assert.rejects(cleanupWorkspace(workspace), { code: 'ENOENT' });
  await assertFixture(workspace.repositoryDirectory);
  await fs.promises.writeFile(marker, token, { flag: 'wx' });
  await cleanupWorkspace(workspace);
});

test('cleanup preflight rejects an unexpected directory link and preserves its target', async (t) => {
  const first = await create(t);
  const second = await create(t);
  const link = join(first.workspace.repositoryDirectory, 'unexpected-link');
  await fs.promises.symlink(second.workspace.repositoryDirectory, link,
    process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(cleanupWorkspace(first.workspace), /not links/);
  await assertFixture(first.workspace.repositoryDirectory);
  await assertFixture(second.workspace.repositoryDirectory);
  await fs.promises.unlink(link);
  await cleanupWorkspace(first.workspace);
  await cleanupWorkspace(second.workspace);
});

test('cleanup refuses a replaced allocation directory even when its marker is copied', async (t) => {
  const { workspace } = await create(t);
  const moved = `${workspace.directory}-retained`;
  await fs.promises.rename(workspace.directory, moved);
  t.diagnostic(`Original workspace temporarily moved to ${moved}; restore it if this test fails.`);
  await fs.promises.mkdir(workspace.directory);
  const marker = join(moved, markerName);
  await fs.promises.copyFile(marker, join(workspace.directory, markerName));
  await assert.rejects(cleanupWorkspace(workspace), /location or identity changed/);
  await assertFixture(join(moved, 'repo'));
  await fs.promises.unlink(join(workspace.directory, markerName));
  await fs.promises.rmdir(workspace.directory);
  await fs.promises.rename(moved, workspace.directory);
  await cleanupWorkspace(workspace);
});
