import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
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

type FileInfo = Pick<fs.Stats, 'isDirectory' | 'isFile' | 'isSymbolicLink'>;

export interface WorkspaceFilesystem {
  readonly promises: {
    lstat(path: string): Promise<FileInfo>;
    stat(path: string): Promise<FileInfo>;
    readdir(path: string): Promise<unknown[]>;
    readFile(path: string): Promise<Uint8Array>;
    readFile(path: string, encoding: 'utf8'): Promise<string>;
    writeFile(path: string, data: string | Uint8Array, options?: { flag: 'wx' }): Promise<void>;
    mkdir(path: string, options?: { recursive: boolean }): Promise<unknown>;
    mkdtemp(prefix: string): Promise<string | Uint8Array>;
    realpath(path: string, options: { encoding: 'utf8' }): Promise<string | Uint8Array>;
    unlink(path: string): Promise<void>;
    rmdir(path: string): Promise<void>;
  };
}

export interface WorkspaceOptions {
  readonly fs?: WorkspaceFilesystem;
  readonly temporaryRoot?: string;
}

interface Allocation {
  readonly parent: string;
  readonly checkout: string;
  readonly token: string;
  readonly fs: WorkspaceFilesystem;
}

interface Entry {
  readonly path: string;
  readonly stat: Pick<fs.Stats, 'isDirectory'>;
}

const allocations = new WeakMap<OwnedWorkspace, Allocation>();

function within(parent: string, child: string): boolean {
  const path = relative(parent, child);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`));
}

async function inspect(path: string, filesystem: WorkspaceFilesystem): Promise<Entry> {
  const stat = await filesystem.promises.lstat(path);
  if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile())) {
    throw new Error(`Workspace paths must be regular files or directories, not links: ${path}`);
  }
  return { path, stat };
}

async function tree(path: string, filesystem: WorkspaceFilesystem): Promise<Entry[]> {
  const entry = await inspect(path, filesystem);
  const entries = [entry];
  if (entry.stat.isDirectory()) {
    const names = (await filesystem.promises.readdir(path)).map((name) => {
      if (typeof name !== 'string') throw new TypeError(`Expected string directory entry at ${path}`);
      return name;
    }).sort();
    for (const name of names) {
      entries.push(...await tree(join(path, name), filesystem));
    }
  }
  return entries;
}

async function assertDisposable(workspace: OwnedWorkspace, allocation: Allocation): Promise<void> {
  const target = workspace.directory;
  const name = basename(target);
  // Guards against empty or missing path segments: join(tmp, '') yields tmp itself.
  if (!isAbsolute(target) || resolve(target) !== target
    || dirname(target) !== allocation.parent
    || !name.startsWith(prefix) || name.length <= prefix.length
    || within(target, allocation.checkout) || within(allocation.checkout, target)) {
    throw new Error(`Refusing to delete unexpected path: ${target}`);
  }
  const marker = join(target, markerName);
  if (await allocation.fs.promises.readFile(marker, 'utf8') !== allocation.token) {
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
  const filesystem = allocation.fs;
  await assertDisposable(workspace, allocation);

  // Reject links anywhere in the tree before deleting anything.
  const marker = join(workspace.directory, markerName);
  const contents = (await tree(workspace.directory, filesystem))
    .filter((entry) => entry.path !== workspace.directory && entry.path !== marker)
    .sort((a, b) => b.path.split(sep).length - a.path.split(sep).length);

  for (const entry of contents) {
    if (entry.stat.isDirectory()) await filesystem.promises.rmdir(entry.path);
    else await filesystem.promises.unlink(entry.path);
  }
  // Failures before marker removal can be retried with the same handle.
  await filesystem.promises.unlink(marker);
  await filesystem.promises.rmdir(workspace.directory);
  allocations.delete(workspace);
}

export async function createFixtureRepository(options: WorkspaceOptions = {}): Promise<{
  readonly workspace: OwnedWorkspace;
  readonly initialCommit: string;
}> {
  const filesystem = options.fs ?? fs;
  const temporaryRoot = options.temporaryRoot ?? tmpdir();
  if (!isAbsolute(temporaryRoot)) throw new Error('Temporary root must be a nonempty absolute path.');
  // memfs returns POSIX-style realpaths even for Windows-style input paths.
  const canonicalParent = await filesystem.promises.realpath(temporaryRoot, { encoding: 'utf8' });
  if (typeof canonicalParent !== 'string') throw new TypeError('Expected a UTF-8 temporary-root path.');
  const parent = resolve(canonicalParent);
  const checkoutPath = await fs.promises.realpath(checkout);
  if (within(checkoutPath, parent)) {
    throw new Error(`Temporary storage must be outside the ColdOpen checkout: ${parent}`);
  }
  const target = await filesystem.promises.mkdtemp(join(parent, prefix));
  if (typeof target !== 'string') throw new TypeError('Expected a string workspace allocation path.');
  const workspace = Object.freeze({
    directory: target,
    repositoryDirectory: join(target, 'repo'),
  });
  try {
    const allocation: Allocation = { parent, checkout: checkoutPath, token: randomUUID(), fs: filesystem };
    await filesystem.promises.writeFile(join(target, markerName), allocation.token, { flag: 'wx' });
    allocations.set(workspace, allocation);
    await assertDisposable(workspace, allocation);
    const source = await tree(fixture, fs);
    await filesystem.promises.mkdir(workspace.repositoryDirectory);
    for (const entry of source) {
      const path = relative(fixture, entry.path);
      if (!path) continue;
      if (path.split(sep).some((step) => step.toLowerCase() === '.git')) {
        throw new Error(`Fixture must not contain Git metadata: ${entry.path}`);
      }
      const destination = join(workspace.repositoryDirectory, path);
      if (entry.stat.isDirectory()) await filesystem.promises.mkdir(destination);
      else await filesystem.promises.writeFile(destination, await fs.promises.readFile(entry.path), { flag: 'wx' });
    }
    const dir = workspace.repositoryDirectory;
    await git.init({ fs: filesystem, dir, defaultBranch: 'main' });
    await git.add({ fs: filesystem, dir, filepath: '.' });
    const identity = {
      name: 'Authoring spike', email: 'spike@example.invalid', timestamp: 0, timezoneOffset: 0,
    };
    const initialCommit = await git.commit({
      fs: filesystem, dir, message: 'Initialize canonical Earnest fixture',
      author: identity, committer: identity,
    });
    return { workspace, initialCommit };
  } catch (cause) {
    throw new Error(`Repository creation failed; workspace retained for inspection at ${target}`, { cause });
  }
}
