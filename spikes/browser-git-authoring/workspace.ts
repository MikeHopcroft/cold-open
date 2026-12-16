import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import type { BigIntStats } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import git from 'isomorphic-git';

const directory = dirname(fileURLToPath(import.meta.url));
const checkout = resolve(directory, '..', '..');
const fixture = join(directory, 'fixture');
const markerName = '.cold-open-workspace-owner';
const prefix = 'cold-open-authoring-';

export interface OwnedWorkspace {
  readonly directory: string;
  readonly repositoryDirectory: string;
}

interface Allocation {
  readonly parent: string;
  readonly checkout: string;
  readonly token: string;
  readonly stat: BigIntStats;
}

interface Entry {
  readonly path: string;
  readonly stat: BigIntStats;
}

const allocations = new WeakMap<OwnedWorkspace, Allocation>();

function within(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`));
}

async function inspect(path: string): Promise<Entry> {
  const stat = await fs.promises.lstat(path, { bigint: true });
  if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) {
    throw new Error(`Workspace paths must be regular files or directories, not links: ${path}`);
  }
  return { path, stat };
}

async function tree(path: string): Promise<Entry[]> {
  const entry = await inspect(path);
  const entries = [entry];
  if (entry.stat.isDirectory()) {
    for (const name of (await fs.promises.readdir(path)).sort()) {
      entries.push(...await tree(join(path, name)));
    }
  }
  return entries;
}

function sameEntry(expected: BigIntStats, actual: BigIntStats): boolean {
  return expected.dev === actual.dev && expected.ino === actual.ino
    && expected.birthtimeNs === actual.birthtimeNs
    && expected.isDirectory() === actual.isDirectory();
}

async function verifyOwnership(workspace: OwnedWorkspace, allocation: Allocation): Promise<void> {
  const target = workspace.directory;
  if (!target || !isAbsolute(target) || resolve(target) !== target
    || dirname(target) !== allocation.parent
    || !target.startsWith(join(allocation.parent, prefix))
    || within(allocation.checkout, target) || within(target, allocation.checkout)) {
    throw new Error(`Unsafe workspace upup target: ${target}`);
  }
  const entry = await inspect(target);
  if (!entry.stat.isDirectory() || !sameEntry(allocation.stat, entry.stat)
    || await fs.promises.realpath(allocation.parent) !== allocation.parent
    || await fs.promises.realpath(target) !== target) {
    throw new Error(`Workspace location or identity changed: ${target}`);
  }
  const marker = join(target, markerName);
  if (!(await inspect(marker)).stat.isFile()
    || await fs.promises.readFile(marker, 'utf8') !== allocation.token) {
    throw new Error(`Workspace ownership marker mismatch: ${marker}`);
  }
}

/**
 * Deletes only a workspace allocated by this module in this process.
 * Callers must stop all workspace writers first.
 */
export async function cleanupWorkspace(workspace: OwnedWorkspace): Promise<void> {
  const allocation = allocations.get(workspace);
  if (!allocation) throw new Error('Cleanup requires the original owned workspace handle.');
  await verifyOwnership(workspace, allocation);

  // Preflight the entire tree before deleting anything, including links inside .git.
  const entries = await tree(workspace.directory);
  const byPath = new Map(entries.map((entry) => [entry.path, entry]));
  const marker = join(workspace.directory, markerName);
  const contents = entries.filter((entry) => entry.path !== workspace.directory && entry.path !== marker);
  contents.sort((a, b) => b.path.split(sep).length - a.path.split(sep).length);

  async function verifyEntryAndParents(entry: Entry): Promise<void> {
    let path = entry.path;
    for (;;) {
      const expected = byPath.get(path);
      if (!expected || !sameEntry(expected.stat, (await inspect(path)).stat)) {
        throw new Error(`Workspace entry changed during cleanup: ${path}`);
      }
      if (path === workspace.directory) break;
      path = dirname(path);
    }
  }

  await verifyOwnership(workspace, allocation);
  for (const entry of contents) {
    await verifyEntryAndParents(entry);
    if (entry.stat.isDirectory()) await fs.promises.rmdir(entry.path);
    else await fs.promises.unlink(entry.path);
  }
  await verifyOwnership(workspace, allocation);
  const markerEntry = byPath.get(marker);
  if (!markerEntry) throw new Error(`Missing workspace ownership marker: ${marker}`);
  await verifyEntryAndParents(markerEntry);
  await fs.promises.unlink(marker);
  await fs.promises.rmdir(workspace.directory);
  allocations.delete(workspace);
}

export async function createFixtureRepository(): Promise<{
  readonly workspace: OwnedWorkspace;
  readonly initialCommit: string;
}> {
  const parent = await fs.promises.realpath(tmpdir());
  const checkoutPath = await fs.promises.realpath(checkout);
  if (within(checkoutPath, parent)) {
    throw new Error(`Temporary storage must be outside the ColdOpen checkout: ${parent}`);
  }
  const target = await fs.promises.mkdtemp(join(parent, prefix));
  const workspace = Object.freeze({
    directory: target,
    repositoryDirectory: join(target, 'repo'),
  });
  try {
    const allocation: Allocation = {
      parent, checkout: checkoutPath, token: randomUUID(),
      stat: (await inspect(target)).stat,
    };
    await fs.promises.writeFile(join(target, markerName), allocation.token, { flag: 'wx' });
    allocations.set(workspace, allocation);
    await verifyOwnership(workspace, allocation);
    const source = await tree(fixture);
    await fs.promises.mkdir(workspace.repositoryDirectory);
    for (const entry of source) {
      const path = relative(fixture, entry.path);
      if (!path) continue;
      if (path.split(sep).some((step) => step.toLowerCase() === '.git')) {
        throw new Error(`Fixture must not contain Git metadata: ${entry.path}`);
      }
      const destination = join(workspace.repositoryDirectory, path);
      if (entry.stat.isDirectory()) await fs.promises.mkdir(destination);
      else await fs.promises.copyFile(entry.path, destination, fs.constants.COPYFILE_EXCL);
    }
    const dir = workspace.repositoryDirectory;
    await git.init({ fs, dir, defaultBranch: 'main' });
    await git.add({ fs, dir, filepath: '.' });
    const identity = {
      name: 'Authoring spike', email: 'spike@example.invalid', timestamp: 0, timezoneOffset: 0,
    };
    const initialCommit = await git.commit({
      fs, dir, message: 'Initialize canonical Earnest fixture',
      author: identity, committer: identity,
    });
    return { workspace, initialCommit };
  } catch (cause) {
    throw new Error(`Repository creation failed; workspace retained for inspection at ${target}`, { cause });
  }
}
