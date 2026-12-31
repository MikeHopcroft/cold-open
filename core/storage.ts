import type { ProjectModel } from './project.ts';

/**
 * Where a session keeps its project. Sessions hold the project in memory and use
 * this only to save edits and to look at history, so the tools do not depend on
 * how or where projects are stored. git-storage.ts provides it for a repository.
 */
export interface ProjectStorage {
  /**
   * Saves one edit, completely or not at all: `model` is the project after it, and
   * `files` is what it changed. If this throws, the session keeps the project as
   * it was before.
   */
  save(model: ProjectModel, files: readonly FileChange[]): Promise<void>;
  /** Absent if this storage keeps only the current project. */
  readonly history?: ProjectHistory;
}

export interface ProjectHistory {
  /** The full ID of a commit, from `HEAD`, an ID, or the start of one. Throws not_found if there is none. */
  resolve(ref: string): Promise<string>;
  load(commit: string): Promise<ProjectModel>;
  /** Newest first. */
  list(): Promise<HistoryEntry[]>;
  /** Records everything saved since the last commit. Returns null if there is nothing. */
  commit(summary: string): Promise<{ commit: string; parent: string; changedFiles: number } | null>;
}

export type HistoryEntry = {
  readonly commit: string;
  readonly parent: string | null;
  readonly summary: string;
  readonly author: string;
  readonly time: string;
};

export type FileChange =
  | { readonly path: string; readonly content: string }
  | { readonly path: string; readonly delete: true };

/** Changes that turn one set of project files into another, deletions last. */
export function diffFiles(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): FileChange[] {
  const writes: FileChange[] = [];
  for (const [path, content] of after) if (before.get(path) !== content) writes.push({ path, content });
  const deletes: FileChange[] = [...before.keys()].filter((path) => !after.has(path)).map((path) => ({ path, delete: true }));
  return [...writes, ...deletes];
}
