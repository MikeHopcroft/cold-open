import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { Database } from '../database.ts';
import { startServer } from '../server.ts';
import { DraftStore } from '../store.ts';
import { earnest } from '../test-support.ts';

/** Serves the page, with a new database each time that is deleted at the end. */

let mode = 'fine';
/** Pretends that the database is slow or down. */
async function pretend(): Promise<void> {
  if (mode === 'down') throw new Error('Pretending that the database is down.');
  if (mode === 'slow') await new Promise((resolve) => setTimeout(resolve, 1000));
}

class PretendStore extends DraftStore {
  override async save(...args: Parameters<DraftStore['save']>) { await pretend(); return super.save(...args); }
  override async load(...args: Parameters<DraftStore['load']>) { await pretend(); return super.load(...args); }
  override async changeTree(...args: Parameters<DraftStore['changeTree']>) { await pretend(); return super.changeTree(...args); }
  override async changeAnnotation(...args: Parameters<DraftStore['changeAnnotation']>) { await pretend(); return super.changeAnnotation(...args); }
}

const port = Number(process.env.PORT ?? 5180);
const log = console.error;
console.error = (...values: unknown[]) => { if (mode !== 'down') log(...values); };

const database = await Database.create();
const store = new PretendStore(database.url);
await store.createTables();
const newDraft = async (draft: string) => {
  const { tree, texts } = await earnest();
  await store.createDraft(draft, tree, texts);
};
await newDraft('main');
const server = await startServer(store);
const web = await createServer({
  root: fileURLToPath(new URL('.', import.meta.url)),
  configFile: false,
  logLevel: 'warn',
  define: { __SERVER__: JSON.stringify(server.url) },
  // Keeps two copies of a library from being loaded, which neither React nor Yjs can cope with.
  resolve: { dedupe: ['react', 'react-dom', 'yjs', '@codemirror/state', '@codemirror/view'] },
  server: { host: '127.0.0.1', port, strictPort: true, fs: { allow: [fileURLToPath(new URL('../../..', import.meta.url))] } },
  plugins: [react(), {
    name: 'test-controls',
    configureServer({ middlewares }) {
      middlewares.use(async (request, response, next) => {
        const url = new URL(request.url!, 'http://localhost');
        if (request.method !== 'POST') return next();
        if (url.pathname === '/pretend') mode = url.searchParams.get('mode')!;
        else if (url.pathname === '/draft') await newDraft(url.searchParams.get('name')!);
        else return next();
        response.end();
      });
    },
  }],
});
await web.listen();
console.log(`
Open these in two windows, side by side:

  http://127.0.0.1:${port}/?name=Ana
  http://127.0.0.1:${port}/?name=Ben

What you write is deleted when you stop this with Ctrl+C.
`);

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.removeAllListeners(signal); // Vite would end the process before this has tidied up.
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    mode = 'fine';
    await web.close();
    await Promise.race([server.stop(), new Promise((resolve) => setTimeout(resolve, 2000))]);
    await store.close();
    await database.remove();
    process.exit();
  });
}
