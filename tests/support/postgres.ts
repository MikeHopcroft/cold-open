import { execFile, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';

/**
 * Real Postgres for tests, in its own process and a temporary folder. The programs
 * come from the npm package embedded-postgres, or from the folder that POSTGRES_BIN names.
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

export class TestPostgres {
  readonly url: string;
  readonly #directory: string;
  readonly #port: number;
  #process: ChildProcess | undefined;

  private constructor(directory: string, port: number) {
    this.#directory = directory;
    this.#port = port;
    this.url = `postgres://postgres@127.0.0.1:${port}/postgres?sslmode=disable`;
  }

  static async create(): Promise<TestPostgres> {
    const postgres = new TestPostgres(await mkdtemp(join(tmpdir(), 'cold-open-postgres-')), await freePort());
    await promisify(execFile)((await programs()).initdb,
      ['-D', join(postgres.#directory, 'data'), '-U', 'postgres', '--auth=trust', '--encoding=UTF8', '--locale=C']);
    await postgres.start();
    return postgres;
  }

  async start(): Promise<void> {
    this.#process = spawn((await programs()).postgres,
      ['-D', join(this.#directory, 'data'), '-p', String(this.#port), '-h', '127.0.0.1', '-k', ''], { stdio: 'ignore' });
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

  async remove(): Promise<void> {
    await this.kill();
    await rm(this.#directory, { recursive: true, force: true });
  }
}
