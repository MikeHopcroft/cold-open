import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createServer } from 'vite';
import { startApp } from '../server/app.ts';
import { Database } from '../server/database.ts';
import { listProjects, personNamed } from '../server/projects.ts';
import { importProject } from '../server/transfer.ts';
import { LocalPostgres } from './postgres.ts';

/**
 * Everything needed for development, on one port: Postgres, the server, and the
 * client with hot reload. The data is kept in .data/, so delete that to start again.
 */

const { values } = parseArgs({ options: { port: { type: 'string', default: '3000' } } });
const path = (relative: string) => fileURLToPath(new URL(relative, import.meta.url));

await mkdir(path('../.data'), { recursive: true });
const postgres = await LocalPostgres.open(path('../.data'));
const vite: { close?: () => Promise<void> } = {};
try {
  const app = await startApp({
    database: postgres.url, port: Number(values.port), log: (message) => console.log(message),
    pages: async (server) => {
      const pages = await createServer({
        configFile: path('../client/vite.config.ts'), appType: 'spa', server: { middlewareMode: true, ws: { server } },
      });
      vite.close = () => pages.close();
      return pages.middlewares;
    },
  });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void app.stop());
  await Promise.race([app.ready, app.stopped]);

  const database = new Database(postgres.url);
  if (!(await listProjects(database)).length) {
    await importProject(database, path('../fixtures/earnest'), 'The Importance of Being Earnest', await personNamed(database, 'Ana'));
    console.log('Added The Importance of Being Earnest, to have something to open.');
  }
  await database.close();
  console.log(`\ncold-open is running at ${app.url}\nIts database is at ${postgres.url}\nPress Ctrl+C to stop.`);
  await app.stopped;
} finally {
  await vite.close?.();
  await postgres.stop();
}
