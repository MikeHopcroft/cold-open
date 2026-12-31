import { startServer } from './server.ts';
import { DraftStore } from './store.ts';

/**
 * The server as its own process, for the crash tests. The parent sends commands,
 * and names the step at which this process should kill itself.
 */

export type Command =
  | { readonly run: 'version'; readonly draft: string }
  | { readonly run: 'fold'; readonly draft: string }
  | { readonly run: 'restore'; readonly draft: string; readonly version: string }
  | { readonly run: 'land'; readonly draft: string; readonly id: string; readonly work: string }
  | { readonly run: 'undo'; readonly draft: string; readonly id: string; readonly landing: string }
  | { readonly run: 'crash'; readonly at: string };
export type Reply = { readonly ready: string } | { readonly done: boolean };

const { DATABASE_URL, PORT, HOUSEKEEPING } = process.env;
let crashAt: string | undefined;
const afterStep = (step: string) => {
  if (step === crashAt) process.kill(process.pid, 'SIGKILL');
};
const reply = (message: Reply) => process.send?.(message);

const store = new DraftStore(DATABASE_URL!, { afterStep });
const server = await startServer(store, { port: Number(PORT), afterStep });

async function run(command: Command): Promise<void> {
  switch (command.run) {
    case 'crash': crashAt = command.at; break;
    case 'version': await store.createVersion(command.draft, 'service'); break;
    case 'fold': await store.fold(command.draft); break;
    case 'land': await server.land(command.draft, { id: command.id, work: command.work, author: 'Agent' }); break;
    case 'undo': await server.undo(command.draft, { id: command.id, landing: command.landing, author: 'Ana' }); break;
    case 'restore': await server.restore(command.draft, command.version, 'service');
  }
}

process.on('message', (command: Command) => {
  run(command).then(() => reply({ done: true }), (error: unknown) => {
    console.log(error);
    reply({ done: false });
  });
});
process.on('disconnect', () => process.exit());

// For the random crash test: make versions and fold far more often than a real server would.
if (HOUSEKEEPING) {
  void (async () => {
    for (;;) {
      await store.createVersion(HOUSEKEEPING, 'service');
      await store.fold(HOUSEKEEPING);
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  })();
}
reply({ ready: server.url });
