#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { startApp } from './app.ts';
import type { App } from './app.ts';
import { builtPages } from './http.ts';

async function main() {
  const { values } = parseArgs({
    options: {
      port: { type: 'string', default: '3000' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });

  if (values.help) {
    console.log(`Usage: cold-open [--port <number>]

Serve cold-open on http://127.0.0.1:3000. Set DATABASE_URL to the address of a
Postgres database, for example postgres://user:password@localhost:5432/coldopen.

Options:
  --port <number>  Listen on this port (0 selects an available port)
  -h, --help      Show this help
  -v, --version   Show the installed version

Press Ctrl+C to stop the server.`);
    return;
  }

  if (values.version) {
    const metadata: unknown = JSON.parse(
      await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
    );
    if (
      typeof metadata !== 'object' ||
      metadata === null ||
      !('version' in metadata) ||
      typeof metadata.version !== 'string'
    ) {
      throw new Error('The installed package is missing its version.');
    }
    console.log(metadata.version);
    return;
  }

  if (!/^\d+$/.test(values.port) || Number(values.port) > 65535) {
    throw new Error('--port must be an integer between 0 and 65535.');
  }

  const { DATABASE_URL } = process.env;
  if (!DATABASE_URL) throw new Error('Set DATABASE_URL to the address of a Postgres database. See --help.');

  let app: App;
  try {
    app = await startApp({ database: DATABASE_URL, port: Number(values.port), pages: () => builtPages(), log: (message) => console.log(message) });
  } catch (error) {
    throw (error as NodeJS.ErrnoException).code === 'EADDRINUSE'
      ? new Error(`Port ${values.port} is already in use. Choose another with --port.`) : error;
  }
  console.log(`cold-open is running at ${app.url}`);
  console.log('Press Ctrl+C to stop.');
  process.once('SIGINT', () => void app.stop());
  process.once('SIGTERM', () => void app.stop());
  await app.stopped;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
