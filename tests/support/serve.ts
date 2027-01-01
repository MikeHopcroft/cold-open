import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { LocalPostgres } from '../../dev/postgres.ts';

/** The built server with a database of its own, for the Playwright tests. Takes the port. */

const postgres = await LocalPostgres.create();
const server = spawn(process.execPath, [fileURLToPath(new URL('../../dist/server/cli.js', import.meta.url)), '--port', process.argv[2]!],
  { stdio: 'inherit', env: { ...process.env, DATABASE_URL: postgres.url } });
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => server.kill('SIGTERM'));
await once(server, 'exit');
await postgres.remove();
