import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import git from 'isomorphic-git';
import { memfs } from 'memfs';
import { cleanupWorkspace, createFixtureRepository } from './workspace.ts';
import type { WorkspaceFilesystem } from '../../core/fs.ts';
import type { WorkspaceOptions } from './workspace.ts';

const fixture = fileURLToPath(new URL('../../fixtures/earnest', import.meta.url));
const markerName = '.cold-open-workspace-owner';

async function create(t: TestContext, options: WorkspaceOptions = {}) {
  const result = await createFixtureRepository(options);
  const lifetime = options.fs && options.fs !== fs ? 'Virtual workspace (process-local)' : 'Disk workspace retained if test fails';
  t.diagnostic(`${lifetime}: ${result.workspace.directory}`);
  return result;
}

async function assertFixture(dir: string, filesystem: WorkspaceFilesystem = fs, source = fixture): Promise<void> {
  for (const name of await fs.promises.readdir(source)) {
    const path = join(source, name);
    const destination = join(dir, relative(fixture, path));
    if ((await fs.promises.lstat(path)).isDirectory()) await assertFixture(dir, filesystem, path);
    else assert.deepEqual(await filesystem.promises.readFile(destination), await fs.promises.readFile(path));
  }
}

for (const backend of ['disk', 'memory']) {
  test(`${backend}: fresh repositories preserve fixture bytes and have independent clean initial commits`, async (t) => {
    const filesystem = backend === 'disk' ? fs : memfs().fs;
    const temporaryRoot = backend === 'disk' ? tmpdir() : join(tmpdir(), `cold-open-memory-${randomUUID()}`);
    if (backend === 'memory') {
      await assert.rejects(fs.promises.lstat(temporaryRoot), { code: 'ENOENT' });
      await filesystem.promises.mkdir(temporaryRoot, { recursive: true });
    }
    const options = { fs: filesystem, temporaryRoot };
    const first = await create(t, options);
    const second = await create(t, options);
    assert.notEqual(first.workspace.directory, second.workspace.directory);
    assert.equal(first.initialCommit, second.initialCommit, 'Fixed fixture and identity produce a reproducible snapshot.');
    for (const { workspace, initialCommit } of [first, second]) {
      const dir = workspace.repositoryDirectory;
      await assertFixture(dir, filesystem);
      assert.equal(await git.currentBranch({ fs: filesystem, dir }), 'main');
      const files = await git.listFiles({ fs: filesystem, dir });
      assert.equal(files.length, 32);
      assert(!files.some((file) => file.includes(markerName)));
      const commit = await git.readCommit({ fs: filesystem, dir, oid: initialCommit });
      assert.deepEqual(commit.commit.parent, []);
      assert.equal(commit.commit.author.email, 'spike@example.invalid');
      for (const [, head, workdir, stage] of await git.statusMatrix({ fs: filesystem, dir })) {
        assert.deepEqual([head, workdir, stage], [1, 1, 1]);
      }
    }
    await filesystem.promises.writeFile(join(first.workspace.repositoryDirectory, 'project.json'), 'changed');
    await assertFixture(second.workspace.repositoryDirectory, filesystem);
    await cleanupWorkspace(first.workspace);
    await assert.rejects(filesystem.promises.lstat(first.workspace.directory), { code: 'ENOENT' });
    await cleanupWorkspace(second.workspace);
    await assert.rejects(cleanupWorkspace(first.workspace), /original owned workspace handle/);
    if (backend === 'memory') {
      assert.deepEqual(await filesystem.promises.readdir(temporaryRoot), []);
      await assert.rejects(fs.promises.lstat(temporaryRoot), { code: 'ENOENT' });
    }
  });
}

test('creation rejects blank/relative temporary roots and storage inside ColdOpen before allocating', async () => {
  for (const temporaryRoot of ['', '.']) {
    await assert.rejects(createFixtureRepository({ temporaryRoot }), /nonempty absolute path/);
  }
  for (const temporaryRoot of [fileURLToPath(new URL('../../', import.meta.url)), fixture]) {
    await assert.rejects(createFixtureRepository({ temporaryRoot }), /outside the ColdOpen checkout/);
  }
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
