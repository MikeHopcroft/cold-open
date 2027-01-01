import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';

/**
 * Real Postgres for development and tests, in its own process. The programs come from
 * the npm package embedded-postgres, or from the folder that POSTGRES_BIN names.
 */
async function programs(): Promise<{ initdb: string; postgres: string }> {
  const folder = process.env.POSTGRES_BIN;
  if (folder) return { initdb: join(folder, 'initdb'), postgres: join(folder, 'postgres') };
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  return await import(`@embedded-postgres/${platform}-${process.arch}`) as { initdb: string; postgres: string };
}

async function freePort(): Promise<number> {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  server.close();
  await once(server, 'close');
  return port;
}

/** If whoever started it was killed, Postgres is still running, and a second one cannot use its folder. */
async function stopLeftover(data: string): Promise<void> {
  const [pid] = (await readFile(join(data, 'postmaster.pid'), 'utf8').catch(() => '')).split('\n');
  if (!Number(pid)) return;
  const alive = () => { try { return process.kill(Number(pid), 0); } catch { return false; } };
  // The number may belong to something else by now.
  const { stdout } = await promisify(execFile)('ps', ['-o', 'command=', '-p', pid!]).catch(() => ({ stdout: '' }));
  if (!stdout.includes(data)) return;
  process.kill(Number(pid), 'SIGINT');
  for (let wait = 0; alive() && wait < 100; wait++) await new Promise((resolve) => setTimeout(resolve, 100));
}

export class LocalPostgres {
  readonly url: string;
  readonly #directory: string;
  readonly #port: number;
  #process: ChildProcess | undefined;

  private constructor(directory: string, port: number) {
    this.#directory = directory;
    this.#port = port;
    this.url = `postgres://postgres@127.0.0.1:${port}/postgres?sslmode=disable`;
  }

  /** A new one in a temporary folder, for a test. */
  static async create(): Promise<LocalPostgres> {
    return LocalPostgres.open(await mkdtemp(join(tmpdir(), 'cold-open-postgres-')));
  }

  /** Starts the one in this folder, and makes it first if there is none. */
  static async open(directory: string): Promise<LocalPostgres> {
    const postgres = new LocalPostgres(directory, await freePort());
    const data = join(directory, 'data');
    if (!existsSync(join(data, 'PG_VERSION'))) {
      await promisify(execFile)((await programs()).initdb, ['-D', data, '-U', 'postgres', '--auth=trust', '--encoding=UTF8', '--locale=C']);
    }
    await stopLeftover(data);
    await postgres.start();
    return postgres;
  }

  async start(): Promise<void> {
    this.#process = spawn((await programs()).postgres,
      ['-D', join(this.#directory, 'data'), '-p', String(this.#port), '-h', '127.0.0.1', '-k', ''], // In a group of its own, so that Ctrl+C reaches only us, and we can stop first.
      { stdio: 'ignore', detached: true });
    for (let attempt = 0; attempt < 200; attempt++) {
      const client = new pg.Client({ connectionString: this.url, connectionTimeoutMillis: 1000 });
      client.on('error', () => undefined);
      try {
        await client.connect();
        await client.query('select 1');
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 50));
      } finally {
        await client.end().catch(() => undefined);
      }
    }
    throw new Error('Postgres did not start.');
  }

  /**
   * Stops it as a crash would. SIGQUIT means stop at once without tidying up;
   * SIGKILL would leave its child processes running.
   */
  async kill(): Promise<void> {
    const running = this.#process;
    this.#process = undefined;
    if (!running || running.exitCode !== null || running.signalCode !== null) return;
    running.kill('SIGQUIT');
    await once(running, 'exit');
  }

  /** Stops it normally, and keeps its data. */
  async stop(): Promise<void> {
    const running = this.#process;
    this.#process = undefined;
    if (!running || running.exitCode !== null || running.signalCode !== null) return;
    running.kill('SIGINT');
    await once(running, 'exit');
  }

  async remove(): Promise<void> {
    await this.kill();
    await rm(this.#directory, { recursive: true, force: true });
  }
}
