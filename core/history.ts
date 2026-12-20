import git from 'isomorphic-git';
import type { JournalFilesystem } from './journal.ts';
import { ProjectError } from './project.ts';
import type { ProjectModel } from './project.ts';

/**
 * Git access for the change and history tools: resolving references, loading a
 * committed project snapshot, committing the working copy, and listing commits.
 */

export interface Author {
  readonly name: string;
  readonly email: string;
}

const decoder = new TextDecoder('utf-8', { fatal: true });

/** Resolves HEAD, a full commit ID, or an abbreviated one of at least four characters. */
export async function resolveCommit(fs: JournalFilesystem, dir: string, ref: string): Promise<string> {
  try {
    if (ref === 'HEAD') return await git.resolveRef({ fs, dir, ref: 'HEAD' });
    if (/^[0-9a-f]{40}$/.test(ref)) {
      await git.readCommit({ fs, dir, oid: ref });
      return ref;
    }
    if (/^[0-9a-f]{4,39}$/.test(ref)) return await git.expandOid({ fs, dir, oid: ref });
  } catch {
    // Fall through to a not_found error below.
  }
  throw new ProjectError('not_found', `No commit ${ref}.`, {
    ref, hint: 'Use working, HEAD, or a commit ID from history.',
  });
}

/** Loads project.json and the text files under files/ from a commit. */
export async function loadSnapshot(fs: JournalFilesystem, dir: string, oid: string): Promise<ProjectModel> {
  const read = async (filepath: string) => decoder.decode((await git.readBlob({ fs, dir, oid, filepath })).blob);
  const document = JSON.parse(await read('project.json')) as Record<string, unknown>;
  const files = new Map<string, string>();
  for (const path of await git.listFiles({ fs, dir, ref: oid })) {
    if (path.startsWith('files/')) files.set(path, await read(path));
  }
  return { document, files };
}

/** Stages every change to the files `include` accepts and commits them; returns null when nothing changed. */
export async function commitWorkingCopy(
  fs: JournalFilesystem, dir: string, message: string, author: Author, include: (path: string) => boolean,
): Promise<{ commit: string; parent: string; changedFiles: number } | null> {
  const parent = await git.resolveRef({ fs, dir, ref: 'HEAD' });
  let changedFiles = 0;
  for (const [filepath, head, workdir, stage] of await git.statusMatrix({ fs, dir, filter: include })) {
    if (head !== workdir) changedFiles++;
    if (workdir === 0 && stage !== 0) await git.remove({ fs, dir, filepath });
    else if (workdir !== 0 && (head !== workdir || workdir !== stage)) await git.add({ fs, dir, filepath });
  }
  if (!changedFiles) return null;
  const commit = await git.commit({ fs, dir, message, author: { ...author } });
  return { commit, parent, changedFiles };
}

export type HistoryEntry = {
  readonly commit: string;
  readonly parent: string | null;
  readonly summary: string;
  readonly author: string;
  readonly time: string;
};

/** Commits reachable from HEAD, newest first. */
export async function listHistory(fs: JournalFilesystem, dir: string): Promise<HistoryEntry[]> {
  return (await git.log({ fs, dir, ref: 'HEAD' })).map(({ oid, commit }) => ({
    commit: oid,
    parent: commit.parent[0] ?? null,
    summary: commit.message.split('\n')[0]!,
    author: commit.author.name,
    time: new Date(commit.author.timestamp * 1000).toISOString(),
  }));
}
