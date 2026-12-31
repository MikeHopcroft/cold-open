import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { memfs } from 'memfs';
import {
  JournalError, renameWithRetry, replayJournal, writeBatch,
} from './journal.ts';
import type { JournalFilesystem } from './journal.ts';
import { diffFiles } from './storage.ts';
import type { FileChange } from './storage.ts';
import { cleanupWorkspace, createFixtureRepository } from '../tests/support/workspace.ts';
import type { WorkspaceFilesystem } from '../tests/support/workspace.ts';

const sceneText = 'files/25/25c96788-3df6-4aa7-a532-ccc5064303e8/text.txt';
const deletedOwner = 'files/7f/7f0e0c9e-eafb-4feb-ab56-037f38041435';
const added = 'files/00/00000000-0000-4000-8000-000000000000/notes.md';

async function repository(t: TestContext, backend: 'disk' | 'memory') {
  const filesystem = (backend === 'disk' ? fs : memfs().fs) as unknown as WorkspaceFilesystem;
  const temporaryRoot = backend === 'disk' ? tmpdir() : join(tmpdir(), `cold-open-journal-${randomUUID()}`);
  if (backend === 'memory') await filesystem.promises.mkdir(temporaryRoot, { recursive: true });
  const { workspace } = await createFixtureRepository({ fs: filesystem, temporaryRoot });
  t.diagnostic(`${backend} workspace: ${workspace.directory}`);
  const options = backend === 'memory' ? { unlinkBeforeReplace: true } : {};
  return { fs: filesystem, dir: workspace.repositoryDirectory, options, cleanup: () => cleanupWorkspace(workspace) };
}

/** Every project file outside .git, keyed by repository-relative path. */
async function snapshot(filesystem: JournalFilesystem, dir: string, relative = ''): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for (const name of (await filesystem.promises.readdir(relative ? join(dir, relative) : dir)).map(String)) {
    if (!relative && name === '.git') continue;
    const path = relative ? `${relative}/${name}` : name;
    if ((await filesystem.promises.lstat(join(dir, path))).isDirectory()) {
      for (const [inner, content] of await snapshot(filesystem, dir, path)) files.set(inner, content);
    } else {
      files.set(path, await filesystem.promises.readFile(join(dir, path), 'utf8'));
    }
  }
  return files;
}

function batch(before: ReadonlyMap<string, string>): { changes: FileChange[]; after: Map<string, string> } {
  const after = new Map(before);
  after.set(sceneText, 'Changed.\n');
  after.set(added, 'New notes.\n');
  after.delete(`${deletedOwner}/text.txt`);
  after.set('project.json', before.get('project.json')!.replace('"Act I"', '"Act One"'));
  return { changes: diffFiles(before, after), after };
}

async function isFolder(filesystem: JournalFilesystem, path: string): Promise<boolean> {
  try {
    return (await filesystem.promises.lstat(path)).isDirectory();
  } catch {
    return false;
  }
}

async function leftovers(filesystem: JournalFilesystem, dir: string): Promise<string[]> {
  const folder = join(dir, '.git', 'cold-open');
  try {
    return (await filesystem.promises.readdir(folder)).map(String);
  } catch {
    return [];
  }
}

for (const backend of ['disk', 'memory'] as const) {
  test(`${backend}: a batch writes, adds, and deletes files and leaves no journal behind`, async (t) => {
    const { fs: filesystem, dir, options, cleanup } = await repository(t, backend);
    const before = await snapshot(filesystem, dir);
    const { changes, after } = batch(before);
    assert.deepEqual(changes.map((change) => [change.path, 'delete' in change]), [
      [sceneText, false], ['project.json', false], [added, false], [`${deletedOwner}/text.txt`, true],
    ]);
    await writeBatch(filesystem, dir, changes, options);
    assert.deepEqual(await snapshot(filesystem, dir), after);
    assert.deepEqual(await leftovers(filesystem, dir), []);
    await assert.rejects(filesystem.promises.lstat(join(dir, ...deletedOwner.split('/'))), { code: 'ENOENT' });
    assert.equal(await replayJournal(filesystem, dir), false);
    await cleanup();
  });
}

test('the journal creates folders one level at a time, as LightningFS requires', async (t) => {
  const { fs: filesystem, dir, options, cleanup } = await repository(t, 'memory');
  // LightningFS's mkdir has no recursive option; this one refuses any options.
  const promises = new Proxy(filesystem.promises, {
    get(target, key) {
      if (key === 'mkdir') {
        return (path: string, ...rest: unknown[]) => {
          if (rest.length) throw new Error(`mkdir was given options: ${JSON.stringify(rest)}`);
          return target.mkdir(path);
        };
      }
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const strict = { promises } as JournalFilesystem;
  const before = await snapshot(filesystem, dir);
  const { changes, after } = batch(before);
  await writeBatch(strict, dir, changes, options);
  assert.deepEqual(await snapshot(filesystem, dir), after, 'the new owner and shard folders were created');
  await cleanup();
});

test('a crash at any step recovers to the previous batch or the new one, never a mix', async (t) => {
  const steps: string[] = [];
  {
    const { fs: filesystem, dir, options, cleanup } = await repository(t, 'memory');
    await writeBatch(filesystem, dir, batch(await snapshot(filesystem, dir)).changes,
      { ...options, afterStep: (step) => { steps.push(step); } });
    await cleanup();
  }
  assert.deepEqual(steps, [
    'blobs', 'written', 'published', `applied:${sceneText}`, `applied:${added}`,
    `deleted:${deletedOwner}/text.txt`, `applied:${deletedOwner}/text.txt`, 'applied:project.json', 'finished',
  ]);
  for (const crash of steps.slice(0, -1)) {
    const { fs: filesystem, dir, options, cleanup } = await repository(t, 'memory');
    const before = await snapshot(filesystem, dir);
    const { changes, after } = batch(before);
    await assert.rejects(writeBatch(filesystem, dir, changes, {
      ...options, afterStep: (step) => { if (step === crash) throw new Error(`crash after ${step}`); },
    }), /crash after/);
    const published = !['blobs', 'written'].includes(crash);
    if (published) await assert.rejects(writeBatch(filesystem, dir, []), /unfinished journal/, crash);
    assert.equal(await replayJournal(filesystem, dir, options), published, crash);
    assert.deepEqual(await snapshot(filesystem, dir), published ? after : before, crash);
    assert.deepEqual(await leftovers(filesystem, dir), [], crash);
    // Snapshots list files only, so check separately that no empty owner folder is left behind.
    assert.equal(await isFolder(filesystem, join(dir, ...deletedOwner.split('/'))), !published, crash);
    await cleanup();
  }
});

test('a crash during replay is completed by the next replay', async (t) => {
  const replaySteps: string[] = [];
  {
    const { fs: filesystem, dir, options, cleanup } = await repository(t, 'memory');
    await assert.rejects(writeBatch(filesystem, dir, batch(await snapshot(filesystem, dir)).changes, {
      ...options, afterStep: (step) => { if (step === 'published') throw new Error('crash'); },
    }));
    await replayJournal(filesystem, dir, { ...options, afterStep: (step) => { replaySteps.push(step); } });
    await cleanup();
  }
  assert.equal(replaySteps.length, 5);
  for (const crash of replaySteps) {
    const { fs: filesystem, dir, options, cleanup } = await repository(t, 'memory');
    const { changes, after } = batch(await snapshot(filesystem, dir));
    await assert.rejects(writeBatch(filesystem, dir, changes, {
      ...options, afterStep: (step) => { if (step === 'published') throw new Error('crash'); },
    }));
    await assert.rejects(replayJournal(filesystem, dir, {
      ...options, afterStep: (step) => { if (step === crash) throw new Error(`crash after ${step}`); },
    }), /crash after/);
    assert.equal(await replayJournal(filesystem, dir, options), true, crash);
    assert.deepEqual(await snapshot(filesystem, dir), after, crash);
    assert.deepEqual(await leftovers(filesystem, dir), [], crash);
    assert.equal(await isFolder(filesystem, join(dir, ...deletedOwner.split('/'))), false, crash);
    await cleanup();
  }
});

test('memfs still mishandles a rename over an existing file, so unlinkBeforeReplace is still needed', async () => {
  // When this fails, memfs has fixed the bug: remove unlinkBeforeReplace and this test.
  const { fs: memory } = memfs();
  await memory.promises.mkdir('/folder');
  await memory.promises.writeFile('/folder/new', 'new');
  await memory.promises.writeFile('/folder/old', 'old');
  await memory.promises.rename('/folder/new', '/folder/old');
  await memory.promises.unlink('/folder/old');
  assert.deepEqual(await memory.promises.readdir('/folder'), []);
  await assert.rejects(memory.promises.rmdir('/folder'), { code: 'ENOTEMPTY' });
});

test('an unfinished journal blocks new batches, and an unreadable one is left in place', async (t) => {
  const { fs: filesystem, dir, options, cleanup } = await repository(t, 'memory');
  const before = await snapshot(filesystem, dir);
  const { changes } = batch(before);
  await assert.rejects(writeBatch(filesystem, dir, changes, {
    ...options, afterStep: (step) => { if (step === 'published') throw new Error('crash'); },
  }));
  await assert.rejects(writeBatch(filesystem, dir, changes), /unfinished journal/);
  assert.equal(await replayJournal(filesystem, dir, options), true);

  const journal = join(dir, '.git', 'cold-open', 'journal.json');
  for (const content of ['{', '{"format":"other","changes":[]}',
    '{"format":"cold-open-journal/1","changes":[{"path":"../escape.txt","oid":"0000000000000000000000000000000000000000"}]}',
    `{"format":"cold-open-journal/1","changes":[{"path":"${sceneText}","oid":"not-an-oid"}]}`]) {
    await filesystem.promises.writeFile(journal, content);
    await assert.rejects(replayJournal(filesystem, dir), JournalError, content);
    assert.equal(await filesystem.promises.readFile(journal, 'utf8'), content);
  }
  await filesystem.promises.unlink(journal);
  await cleanup();
});

test('the journal refuses a repository directory that is empty, relative, or not a project repository', async (t) => {
  const { fs: filesystem, dir, options, cleanup } = await repository(t, 'memory');
  const before = await snapshot(filesystem, dir);
  const change: FileChange[] = [{ path: sceneText, content: 'x' }];
  for (const bad of ['', 'repo', '.', dirname(dir), join(dir, 'files')]) {
    await assert.rejects(writeBatch(filesystem, bad, change, options), JournalError, JSON.stringify(bad));
    await assert.rejects(replayJournal(filesystem, bad, options), JournalError, JSON.stringify(bad));
  }
  assert.deepEqual(await snapshot(filesystem, dir), before);
  await cleanup();
});

test('batches are confined to project.json and identity-keyed text paths', async (t) => {
  const { fs: filesystem, dir, options, cleanup } = await repository(t, 'memory');
  const before = await snapshot(filesystem, dir);
  const id = '25c96788-3df6-4aa7-a532-ccc5064303e8';
  for (const path of [
    '../escape.txt', 'files/../project.json', '.git/config', 'notes.txt', `files/25/${id}/../x.txt`,
    `files/ab/${id}/text.txt`, 'C:\\escape.txt', '/escape.txt', `files/25/${id}/Text.txt`,
    `files/25/${id}/text.json`, `files/25/${id}`, 'files/25/not-an-id/text.txt', '',
  ]) {
    await assert.rejects(writeBatch(filesystem, dir, [{ path, content: 'x' }]), JournalError, path);
  }
  await assert.rejects(writeBatch(filesystem, dir, [{ path: 'project.json', delete: true }]), /cannot be deleted/);
  await assert.rejects(writeBatch(filesystem, dir, [{ path: sceneText, content: 'a' }, { path: sceneText, content: 'b' }]),
    /only once/);
  assert.deepEqual(await snapshot(filesystem, dir), before);
  assert.deepEqual(await leftovers(filesystem, dir), []);
  await cleanup();
});

test('rename retries transient lock errors briefly and reports other errors immediately', async () => {
  const failing = (codes: (string | undefined)[]) => {
    let calls = 0;
    const filesystem = {
      promises: {
        rename: async () => {
          const code = codes[calls++];
          if (code) throw Object.assign(new Error(code), { code });
        },
      },
    } as unknown as JournalFilesystem;
    return { filesystem, calls: () => calls };
  };
  const transient = failing(['EPERM', 'EBUSY', 'EACCES', undefined]);
  await renameWithRetry(transient.filesystem, 'a', 'b', [0, 0, 0]);
  assert.equal(transient.calls(), 4);
  const persistent = failing(['EPERM', 'EPERM', 'EPERM', 'EPERM']);
  await assert.rejects(renameWithRetry(persistent.filesystem, 'a', 'b', [0, 0, 0]), { code: 'EPERM' });
  assert.equal(persistent.calls(), 4);
  const missing = failing(['ENOENT']);
  await assert.rejects(renameWithRetry(missing.filesystem, 'a', 'b', [0, 0, 0]), { code: 'ENOENT' });
  assert.equal(missing.calls(), 1);
});
