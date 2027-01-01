import { loadProject, projectFiles } from './files.ts';
import { commitWorkingCopy, listHistory, loadSnapshot, resolveCommit } from './history.ts';
import type { Author } from './history.ts';
import { diffFiles, replayJournal, writeBatch } from './journal.ts';
import type { JournalFilesystem, JournalOptions } from './journal.ts';
import { defaultSchema } from './project.ts';
import type { Schema } from './project.ts';
import { ProjectSession } from './session.ts';
import type { ProjectStorage } from './storage.ts';

/** Keeps a project in a Git repository: edits in the working copy, saved through the journal, and history in commits. */

/** The fixed identity for commits made by the spike. */
export const spikeAuthor: Author = { name: 'Authoring spike', email: 'spike@example.invalid' };

export interface RepositoryOptions {
  readonly schema?: Schema;
  readonly journal?: JournalOptions;
  readonly author?: Author;
}

export function gitStorage(
  fs: JournalFilesystem, dir: string, { schema = defaultSchema, journal = {}, author = spikeAuthor }: RepositoryOptions = {},
): ProjectStorage {
  return {
    save: (before, after) => writeBatch(fs, dir, diffFiles(projectFiles(before, schema), projectFiles(after, schema)), journal),
    history: {
      resolve: (ref) => resolveCommit(fs, dir, ref),
      load: (commit) => loadSnapshot(fs, dir, commit, schema),
      list: () => listHistory(fs, dir),
      commit: (summary) => commitWorkingCopy(fs, dir, summary, author, (path) => path === 'project.json' || path.startsWith('files/')),
    },
  };
}

/**
 * Opens a session that can edit a repository and use its history. Any journal left
 * by an interrupted batch is replayed first. Set `journal.unlinkBeforeReplace` only
 * for in-memory filesystems.
 */
export async function openRepository(fs: JournalFilesystem, dir: string, options: RepositoryOptions = {}): Promise<ProjectSession> {
  await replayJournal(fs, dir, options.journal);
  return new ProjectSession(await loadProject(fs.promises, dir, options.schema), options.schema, gitStorage(fs, dir, options));
}
