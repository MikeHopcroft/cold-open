import git from 'isomorphic-git';
import type { ProjectFilesystem } from './fs.ts';
import { isAbsolute, join } from './paths.ts';
import { isTextFilePath } from './project.ts';

/**
 * Write-ahead journal for batches that change project.json and text files.
 * Writes are confined to project.json and identity-keyed paths under files/;
 * journal and temporary files live in .git/cold-open/, never in the project.
 */

export const journalFormat = 'cold-open-journal/1';

export interface JournalFilesystem extends ProjectFilesystem {
  readonly promises: ProjectFilesystem['promises'] & {
    rename(from: string, to: string): Promise<void>;
  };
}

export type FileChange =
  | { readonly path: string; readonly content: string }
  | { readonly path: string; readonly delete: true };

type JournalEntry =
  | { readonly path: string; readonly oid: string }
  | { readonly path: string; readonly delete: true };

interface Journal {
  readonly format: typeof journalFormat;
  readonly changes: readonly JournalEntry[];
}

export interface JournalOptions {
  /** Delays in milliseconds between rename attempts; one attempt more than delays. */
  readonly retryDelays?: readonly number[];
  /**
   * Remove an existing file before renaming over it. Use only for in-memory
   * filesystems, where crash atomicity is moot: memfs 4.80.1 leaves a hidden
   * directory entry after a rename replaces a file, so the folder never empties.
   */
  readonly unlinkBeforeReplace?: boolean;
  /** Test hook called after each step; throwing simulates a crash at that point. */
  readonly afterStep?: (step: string) => void | Promise<void>;
}

const defaultRetryDelays = [20, 40, 80, 160, 320];
const transientRenameErrors = new Set(['EPERM', 'EACCES', 'EBUSY']);
const oidPattern = /^[0-9a-f]{40}$/;

export class JournalError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JournalError';
  }
}

/** Throws unless the path is project.json or a text file path that textFilePath can produce. */
export function assertWritablePath(path: string): void {
  if (path !== 'project.json' && !(typeof path === 'string' && isTextFilePath(path))) {
    throw new JournalError(`Journal writes are limited to project.json and files/<shard>/<id>/...: ${path}`);
  }
}

/**
 * Throws unless `dir` is an absolute path to a folder holding a .git folder and a
 * project.json file. Journal paths are confined to `dir`, so `dir` must be right:
 * an empty or relative one would resolve against the current working directory.
 */
export async function assertRepositoryDir(fs: JournalFilesystem, dir: string): Promise<void> {
  if (typeof dir !== 'string' || !isAbsolute(dir)) {
    throw new JournalError(`The repository directory must be an absolute path: ${JSON.stringify(dir)}`);
  }
  const kind = async (path: string) => {
    try {
      const stat = await fs.promises.lstat(path);
      return stat.isDirectory() ? 'folder' : stat.isFile() ? 'file' : 'other';
    } catch (error) {
      if (code(error) === 'ENOENT') return 'missing';
      throw error;
    }
  };
  if (await kind(join(dir, '.git')) !== 'folder' || await kind(join(dir, 'project.json')) !== 'file') {
    throw new JournalError(`Not a project repository (expected .git and project.json): ${dir}`);
  }
}

function journalDir(dir: string): string {
  return join(dir, '.git', 'cold-open');
}

function local(dir: string, path: string): string {
  return join(dir, ...path.split('/'));
}

/**
 * Creates each folder of `path` below `dir` that does not exist yet. `dir` is
 * known to exist, so nothing is created outside it; and mkdir takes no
 * recursive option, which LightningFS does not support.
 */
async function makeFolders(fs: JournalFilesystem, dir: string, path: string): Promise<void> {
  if (!path) return;
  const steps = path.split('/');
  for (let depth = 1; depth <= steps.length; depth++) {
    try {
      await fs.promises.mkdir(local(dir, steps.slice(0, depth).join('/')));
    } catch (error) {
      if (code(error) !== 'EEXIST') throw error;
    }
  }
}

function code(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code;
}

async function exists(fs: JournalFilesystem, path: string): Promise<boolean> {
  try {
    await fs.promises.lstat(path);
    return true;
  } catch (error) {
    if (code(error) === 'ENOENT') return false;
    throw error;
  }
}

/** Renames, retrying briefly when Windows reports a transient lock (EPERM, EACCES, EBUSY). */
export async function renameWithRetry(
  fs: JournalFilesystem, from: string, to: string, delays: readonly number[] = defaultRetryDelays,
): Promise<void> {
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.promises.rename(from, to);
      return;
    } catch (error) {
      if (attempt >= delays.length || !transientRenameErrors.has(code(error) ?? '')) throw error;
      await new Promise((resolve) => setTimeout(resolve, delays[attempt]));
    }
  }
}

/** Changes that turn one set of project files into another, deletions last. */
export function diffFiles(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): FileChange[] {
  const writes: FileChange[] = [];
  for (const [path, content] of after) if (before.get(path) !== content) writes.push({ path, content });
  const deletes: FileChange[] = [...before.keys()].filter((path) => !after.has(path)).map((path) => ({ path, delete: true }));
  return [...writes, ...deletes];
}

function parseJournal(text: string): Journal {
  let journal: unknown;
  try {
    journal = JSON.parse(text);
  } catch {
    throw new JournalError('The journal is not valid JSON; it was left in place for inspection.');
  }
  const value = journal as Journal;
  if (value?.format !== journalFormat || !Array.isArray(value.changes)) {
    throw new JournalError(`Unrecognized journal format; expected ${journalFormat}. It was left in place.`);
  }
  for (const entry of value.changes) {
    assertWritablePath(entry?.path);
    if (!('delete' in entry && entry.delete === true) && !('oid' in entry && oidPattern.test(entry.oid))) {
      throw new JournalError(`Invalid journal entry for ${entry.path}; the journal was left in place.`);
    }
  }
  return value;
}

async function removeEmptyParents(fs: JournalFilesystem, dir: string, path: string): Promise<void> {
  // Remove the owner and shard folders when they become empty; never files/ itself.
  // A folder may already be gone if a replay repeats this after a crash.
  const steps = path.split('/');
  for (let depth = steps.length - 1; depth > 1; depth--) {
    const folder = local(dir, steps.slice(0, depth).join('/'));
    let entries: unknown[];
    try {
      entries = await fs.promises.readdir(folder);
    } catch (error) {
      if (code(error) === 'ENOENT') continue;
      throw error;
    }
    if (entries.length) return;
    await fs.promises.rmdir(folder);
  }
}

async function apply(
  fs: JournalFilesystem, dir: string, journal: Journal, options: JournalOptions,
): Promise<void> {
  const staging = join(journalDir(dir), 'staging');
  await makeFolders(fs, dir, '.git/cold-open/staging');
  const ordered = [
    ...journal.changes.filter((entry) => entry.path !== 'project.json'),
    ...journal.changes.filter((entry) => entry.path === 'project.json'),
  ];
  for (const [index, entry] of ordered.entries()) {
    const target = local(dir, entry.path);
    if ('oid' in entry) {
      const { blob } = await git.readBlob({ fs, dir, oid: entry.oid });
      const temporary = join(staging, String(index));
      await fs.promises.writeFile(temporary, blob);
      await makeFolders(fs, dir, entry.path.split('/').slice(0, -1).join('/'));
      if (options.unlinkBeforeReplace && await exists(fs, target)) await fs.promises.unlink(target);
      await renameWithRetry(fs, temporary, target, options.retryDelays);
    } else {
      if (await exists(fs, target)) await fs.promises.unlink(target);
      await options.afterStep?.(`deleted:${entry.path}`);
      // Runs even if the file was already gone, so a crash before this point leaves no empty folders.
      await removeEmptyParents(fs, dir, entry.path);
    }
    await options.afterStep?.(`applied:${entry.path}`);
  }
}

async function clearStaging(fs: JournalFilesystem, dir: string): Promise<void> {
  const staging = join(journalDir(dir), 'staging');
  if (!(await exists(fs, staging))) return;
  for (const name of await fs.promises.readdir(staging)) await fs.promises.unlink(join(staging, String(name)));
  await fs.promises.rmdir(staging);
}

async function finish(fs: JournalFilesystem, dir: string): Promise<void> {
  // Clear staging first: if interrupted here, the journal still exists and replay finishes the job.
  await clearStaging(fs, dir);
  await fs.promises.unlink(join(journalDir(dir), 'journal.json'));
}

/** Writes a batch atomically: after a crash, `replayJournal` completes it or it never happened. */
export async function writeBatch(
  fs: JournalFilesystem, dir: string, changes: readonly FileChange[], options: JournalOptions = {},
): Promise<void> {
  await assertRepositoryDir(fs, dir);
  for (const change of changes) {
    assertWritablePath(change.path);
    if (change.path === 'project.json' && 'delete' in change) throw new JournalError('project.json cannot be deleted.');
  }
  if (new Set(changes.map((change) => change.path)).size !== changes.length) {
    throw new JournalError('A batch may change each path only once.');
  }
  if (await exists(fs, join(journalDir(dir), 'journal.json'))) {
    throw new JournalError('An unfinished journal exists; replay it before writing.');
  }
  const encoder = new TextEncoder();
  const entries: JournalEntry[] = [];
  for (const change of changes) {
    entries.push('delete' in change
      ? { path: change.path, delete: true }
      : { path: change.path, oid: await git.writeBlob({ fs, dir, blob: encoder.encode(change.content) }) });
  }
  await options.afterStep?.('blobs');
  const folder = journalDir(dir);
  await makeFolders(fs, dir, '.git/cold-open');
  const journal: Journal = { format: journalFormat, changes: entries };
  const temporary = join(folder, 'journal.json.tmp');
  await fs.promises.writeFile(temporary, JSON.stringify(journal, null, 2));
  await options.afterStep?.('written');
  await renameWithRetry(fs, temporary, join(folder, 'journal.json'), options.retryDelays);
  await options.afterStep?.('published');
  await apply(fs, dir, journal, options);
  await finish(fs, dir);
  await options.afterStep?.('finished');
}

/**
 * Completes an interrupted batch, or discards one that was never published.
 * Returns true if a published journal was replayed.
 */
export async function replayJournal(fs: JournalFilesystem, dir: string, options: JournalOptions = {}): Promise<boolean> {
  await assertRepositoryDir(fs, dir);
  const folder = journalDir(dir);
  const unpublished = join(folder, 'journal.json.tmp');
  if (await exists(fs, unpublished)) await fs.promises.unlink(unpublished);
  const path = join(folder, 'journal.json');
  if (!(await exists(fs, path))) {
    await clearStaging(fs, dir);
    return false;
  }
  const journal = parseJournal(await fs.promises.readFile(path, 'utf8'));
  await apply(fs, dir, journal, options);
  await finish(fs, dir);
  return true;
}
