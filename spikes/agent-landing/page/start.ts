import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';
import { RateLimiter } from '../../../agent/limiter.ts';
import type { ModelClient } from '../../../agent/loop.ts';
import { loadInstructions } from '../../../agent/node/brief.ts';
import { foundryClient, foundryConfig } from '../../../agent/node/foundry.ts';
import { Agents } from '../agents.ts';
import { Database } from '../database.ts';
import { scriptedModel } from '../scripted.ts';
import { startServer } from '../server.ts';
import type { DraftServer } from '../server.ts';
import { DraftStore } from '../store.ts';
import { earnest } from '../test-support.ts';

/** Serves the page, with a new database each time that is deleted at the end. */

const port = Number(process.env.PORT ?? 5180);
/** How long the scripted agent takes over each step, in milliseconds. */
let pace = Number(process.env.PACE ?? 4000);

const models: Record<string, ModelClient> = { scripted: scriptedModel(() => pace) };
const real = Boolean(process.env.FOUNDRY_ENDPOINT && process.env.FOUNDRY_DEPLOYMENT);
if (real) {
  const tokensPerMinute = Number(process.env.TOKENS_PER_MINUTE ?? 100_000) * 0.8;
  models.real = foundryClient(foundryConfig(), { maxOutputTokens: 6000, limiter: new RateLimiter({ tokensPerMinute, requestsPerMinute: 60 }) });
}

const database = await Database.create();
const store = new DraftStore(database.url);
await store.createTables();
const newDraft = async (draft: string) => {
  const { tree, texts } = await earnest();
  await store.createDraft(draft, tree, texts);
};
await newDraft('main');
const agents: Agents = new Agents({ store, server: () => server, models, instructions: loadInstructions() });
const server: DraftServer = await startServer(store, { greet: (draft) => ({ type: 'runs', runs: agents.list(draft) }) });

/** What the page can ask for. Nobody is signed in, and nothing is checked. */
const actions: Record<string, (body: any) => unknown> = {
  '/draft': ({ name }) => newDraft(name),
  '/pace': ({ milliseconds }) => { pace = milliseconds; },
  '/ask': ({ draft, ...request }) => agents.start(draft, request),
  '/stop': ({ run }) => agents.stop(run),
  '/changes': ({ run }) => agents.changes(run),
  '/undo': ({ run, ...options }) => agents.undo(run, options),
  '/choose': ({ run, ...options }) => agents.choose(run, options),
  '/dismiss': ({ run }) => agents.dismiss(run),
};

const web = await createServer({
  root: fileURLToPath(new URL('.', import.meta.url)),
  configFile: false,
  logLevel: 'warn',
  define: { __SERVER__: JSON.stringify(server.url), __REAL__: JSON.stringify(real) },
  // Keeps two copies of a library from being loaded, which neither React nor Yjs can cope with.
  resolve: { dedupe: ['react', 'react-dom', 'yjs', '@codemirror/state', '@codemirror/view'] },
  server: { host: '127.0.0.1', port, strictPort: true, fs: { allow: [fileURLToPath(new URL('../../..', import.meta.url))] } },
  plugins: [react(), {
    name: 'actions',
    configureServer({ middlewares }) {
      middlewares.use(async (request, response, next) => {
        const action = request.method === 'POST' ? actions[request.url!] : undefined;
        if (!action) return next();
        try {
          let body = '';
          for await (const part of request) body += part;
          const result = await action(JSON.parse(body));
          response.setHeader('Content-Type', 'application/json').end(JSON.stringify(result ?? null));
        } catch (error) {
          response.statusCode = 500;
          response.end((error as Error).message);
        }
      });
    },
  }],
});
await web.listen();
console.log(`
Open these in two windows, side by side:

  http://127.0.0.1:${port}/?name=Ana
  http://127.0.0.1:${port}/?name=Ben

${real ? 'The real model is available, and costs tokens.' : 'Only the scripted agent is available. See README.md for how to use the real model.'}
What you write is deleted when you stop this with Ctrl+C.
`);

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.removeAllListeners(signal); // Vite would end the process before this has tidied up.
  process.on(signal, async () => {
    if (stopping) return;
    stopping = true;
    await web.close();
    await Promise.race([server.stop(), new Promise((resolve) => setTimeout(resolve, 2000))]);
    await store.close();
    await database.remove();
    process.exit();
  });
}
