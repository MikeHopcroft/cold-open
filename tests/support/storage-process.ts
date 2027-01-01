import * as Y from 'yjs';
import { Database } from '../../server/database.ts';
import { foldEdits } from '../../server/drafts.ts';
import { saveEdit } from '../../server/edits.ts';
import { createVersion, restoreVersion } from '../../server/versions.ts';
import { storedDocument } from './drafts.ts';

/**
 * The storage code in a process of its own, which the crash tests kill. The parent
 * sends commands, and may name the step at which this process should kill itself.
 */

export type Command =
  | { readonly run: 'save'; readonly draft: string; readonly author: string; readonly edit: number; readonly data: Uint8Array }
  | { readonly run: 'version'; readonly draft: string }
  | { readonly run: 'fold'; readonly draft: string }
  | { readonly run: 'restore'; readonly draft: string; readonly version: string; readonly author: string }
  /** Makes versions and folds far more often than a real server would. */
  | { readonly run: 'housekeeping'; readonly draft: string }
  | { readonly run: 'crash'; readonly at: string };
export type Reply =
  | { readonly ready: true }
  | { readonly stored: number; readonly author: string }
  | { readonly done: Command['run'] }
  | { readonly failed: Command['run']; readonly message: string };

let crashAt: string | undefined;
const database = new Database(process.env.DATABASE_URL!, {
  afterStep: (step) => { if (step === crashAt) process.kill(process.pid, 'SIGKILL'); },
});
const reply = (message: Reply) => process.send!(message);
/** The drafts that are open here, as a live server would have them. */
const open = new Map<string, Promise<Y.Doc>>();
/** Each author's edits are stored in the order they were sent, as on one connection. */
const queues = new Map<string, Promise<unknown>>();

async function run(command: Command): Promise<void> {
  switch (command.run) {
    case 'save': {
      const { draft, author, edit, data } = command;
      const saved = (queues.get(author) ?? Promise.resolve()).then(async () => {
        const opening = open.get(draft) ?? storedDocument(database, draft);
        open.set(draft, opening);
        opening.catch(() => open.delete(draft));
        const document = await opening;
        await saveEdit(database, draft, author, data, document);
        Y.applyUpdate(document, data);
      });
      queues.set(author, saved.catch(() => undefined));
      await saved;
      reply({ stored: edit, author });
      return;
    }
    case 'version': await createVersion(database, command.draft, null, 'paused'); break;
    case 'fold': await foldEdits(database, command.draft); break;
    case 'restore': {
      const update = await restoreVersion(database, command.draft, command.version, command.author);
      Y.applyUpdate(await (open.get(command.draft) ?? storedDocument(database, command.draft)), update);
      break;
    }
    case 'crash': crashAt = command.at; break;
    case 'housekeeping':
      for (;;) {
        await createVersion(database, command.draft, null, 'writing');
        await foldEdits(database, command.draft);
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
  }
  reply({ done: command.run });
}

process.on('message', (command: Command) => {
  run(command).catch((error: unknown) => reply({ failed: command.run, message: String(error) }));
});
process.on('disconnect', () => process.exit());
reply({ ready: true });
