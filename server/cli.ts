#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { createAppServer } from './server.ts';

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

Serve the cold-open introductory page on http://127.0.0.1:3000.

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

  const server = createAppServer();
  server.on('error', (error: NodeJS.ErrnoException) => {
    console.error(
      error.code === 'EADDRINUSE'
        ? `Port ${values.port} is already in use. Choose another with --port.`
        : `Unable to start server: ${error.message}`,
    );
    process.exitCode = 1;
  });
  server.listen(Number(values.port), '127.0.0.1', () => {
    const address = server.address();
    if (address && typeof address !== 'string') {
      console.log(`cold-open is running at http://127.0.0.1:${address.port}`);
      console.log('Press Ctrl+C to stop.');
    }
  });

  const stop = () => {
    server.close((error) => {
      if (error) {
        console.error(`Unable to stop server: ${error.message}`);
        process.exitCode = 1;
      }
    });
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
