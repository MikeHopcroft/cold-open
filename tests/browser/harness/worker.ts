import './buffer-global.ts';
import FS from '@isomorphic-git/lightning-fs';
import git from 'isomorphic-git';
import type { JournalFilesystem } from '../../../core/journal.ts';
import { textVersion } from '../../../core/project.ts';
import { openRepository } from '../../../core/git-storage.ts';
import type { ProjectSession } from '../../../core/session.ts';
import type { Request, Response } from './protocol.ts';

// The worker side of the harness: runs the core on LightningFS, as the web
// client will. Each test uses its own filesystem name, so tests do not share
// IndexedDB state, and a reloaded page can reopen the same one.

const dir = '/repo';
const fixture = import.meta.glob<string>('../../../fixtures/earnest/**/*', { query: '?raw', import: 'default', eager: true });
const fixturePrefix = '../../../fixtures/earnest/';

const filesystems = new Map<string, FS>();
const sessions = new Map<string, ProjectSession>();

function filesystem(name: string, wipe = false): FS {
  let fs = filesystems.get(name);
  if (!fs || wipe) {
    fs = new FS(name, { wipe });
    filesystems.set(name, fs);
  }
  return fs;
}

const asJournal = (fs: FS) => fs as unknown as JournalFilesystem;

async function makeFolders(fs: FS, path: string): Promise<void> {
  let current = '';
  for (const step of path.split('/').filter(Boolean)) {
    current += `/${step}`;
    try {
      await fs.promises.mkdir(current);
    } catch (error) {
      if ((error as { code?: string }).code !== 'EEXIST') throw error;
    }
  }
}

/** Writes the fixture to a fresh filesystem and commits it, as the Node test workspaces do. */
async function create(name: string): Promise<{ commit: string; files: number }> {
  const fs = filesystem(name, true);
  sessions.delete(name);
  const paths = Object.keys(fixture).map((key) => key.slice(fixturePrefix.length));
  for (const path of paths) {
    await makeFolders(fs, `${dir}/${path.split('/').slice(0, -1).join('/')}`);
    await fs.promises.writeFile(`${dir}/${path}`, fixture[fixturePrefix + path]!, 'utf8');
  }
  await git.init({ fs, dir, defaultBranch: 'main' });
  for (const filepath of paths) await git.add({ fs, dir, filepath });
  const commit = await git.commit({
    fs, dir, message: 'Initialize canonical Earnest fixture',
    author: { name: 'Harness', email: 'harness@example.invalid', timestamp: 0, timezoneOffset: 0 },
  });
  return { commit, files: paths.length };
}

/** Opens the project, replaying any leftover journal. `crashAt` makes the session's edits fail at that step. */
async function open(name: string, crashAt?: string): Promise<{ revision: string }> {
  const afterStep = crashAt ? (step: string) => { if (step === crashAt) throw new Error(`crash at ${step}`); } : undefined;
  const session = await openRepository(asJournal(filesystem(name)), dir, { journal: afterStep ? { afterStep } : {} });
  sessions.set(name, session);
  return { revision: session.revision };
}

/** Calls a tool; `edit` gets the session's current revision, as the agent adapter supplies it. */
async function invoke(name: string, tool: string, args: Record<string, unknown>): Promise<unknown> {
  const session = sessions.get(name);
  if (!session) throw new Error(`No open session for ${name}.`);
  return session.invoke(tool, tool === 'edit' ? { ...args, revision: session.revision } : args);
}

/** Runs an edit that is expected to crash at the step the session was opened with. */
async function crashedEdit(name: string, operations: unknown[]): Promise<{ message: string }> {
  const session = sessions.get(name)!;
  try {
    await session.edit({ revision: session.revision, operations });
  } catch (error) {
    return { message: (error as Error).message };
  }
  throw new Error('The edit did not crash.');
}

/** Reads raw files without opening a session, so nothing is replayed: what storage holds now. */
async function inspect(name: string, paths: readonly string[]): Promise<Record<string, string | null>> {
  const fs = filesystem(name);
  const result: Record<string, string | null> = {};
  for (const path of paths) {
    try {
      result[path] = await fs.promises.readFile(`${dir}/${path}`, 'utf8') as string;
    } catch (error) {
      if ((error as { code?: string }).code !== 'ENOENT') throw error;
      result[path] = null;
    }
  }
  return result;
}

const scope = self as unknown as {
  addEventListener(type: 'message', listener: (event: MessageEvent<Request>) => void): void;
  postMessage(message: Response): void;
};

scope.addEventListener('message', async ({ data: { id, op, args } }) => {
  const name = String(args.name);
  try {
    let result: unknown;
    if (op === 'create') result = await create(name);
    else if (op === 'open') result = await open(name, args.crashAt as string | undefined);
    else if (op === 'invoke') result = await invoke(name, String(args.tool), args.args as Record<string, unknown>);
    else if (op === 'crashedEdit') result = await crashedEdit(name, args.operations as unknown[]);
    else if (op === 'inspect') result = await inspect(name, args.paths as string[]);
    // LightningFS saves its folder tree 500 ms after the last operation; flush saves it now.
    else if (op === 'flush') result = await filesystem(name).promises.flush();
    else result = (args.texts as string[]).map(textVersion);
    scope.postMessage({ id, result });
  } catch (error) {
    const { message, code } = error as { message?: string; code?: string };
    scope.postMessage({ id, error: { message: message ?? String(error), ...(code ? { code } : {}) } });
  }
});
