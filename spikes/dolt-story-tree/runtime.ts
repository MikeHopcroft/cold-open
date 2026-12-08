import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { open, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createConnection } from 'mysql2/promise';
import type { Connection, RowDataPacket } from 'mysql2/promise';

interface VersionRow extends RowDataPacket {
  version: string;
  server_id: number;
}

async function availablePort(): Promise<number> {
  const socket = createServer();
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.listen(0, '127.0.0.1', resolve);
  });
  const address = socket.address();
  assert(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) => {
    socket.close((error) => error ? reject(error) : resolve());
  });
  return address.port;
}

export async function withDolt(
  directory: string, run: (db: Connection) => Promise<void>,
): Promise<void> {
  const port = await availablePort();
  const serverId = randomInt(1, 0x1_0000_0000);
  const config = join(directory, 'server.yaml');
  const logPath = join(directory, 'server.log');
  await writeFile(config, `listener:
  host: "127.0.0.1"
  port: ${port}
data_dir: "."
behavior:
  autocommit: true
  dolt_transaction_commit: false
  auto_gc_behavior:
    enable: false
system_variables:
  server_id: ${serverId}
`);
  const log = await open(logPath, 'a');
  const child = spawn(process.env.DOLT_BIN ?? 'dolt', ['sql-server', '--config', config], {
    cwd: directory,
    stdio: ['ignore', log.fd, log.fd],
    windowsHide: true,
  });
  let spawnError: Error | undefined;
  let exited = false;
  child.once('error', (error) => { spawnError = error; });
  const closed = new Promise<void>((resolve) => {
    child.once('close', () => { exited = true; resolve(); });
  });
  let db: Connection | undefined;
  const interrupt = (signal: string) => {
    console.error(`Interrupted by ${signal}; stopping spike-owned Dolt server.`);
    process.exitCode = 1;
    db?.destroy();
    if (!exited) child.kill();
  };
  const onSigint = () => interrupt('SIGINT');
  const onSigterm = () => interrupt('SIGTERM');
  process.once('SIGINT', onSigint);
  process.once('SIGTERM', onSigterm);
  try {
    const deadline = Date.now() + 30_000;
    while (!db) {
      if (spawnError) throw spawnError;
      if (exited) throw new Error(`Dolt exited during startup. See ${logPath}`);
      if (Date.now() >= deadline) throw new Error(`Dolt startup timed out. See ${logPath}`);
      try {
        db = await createConnection({
          host: '127.0.0.1', port, user: 'root', password: '',
          connectTimeout: 1_000,
        });
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && error.code === 'ECONNREFUSED')) {
          throw error;
        }
        await delay(100);
      }
    }
    const [versions] = await db.query<VersionRow[]>(
      'SELECT DOLT_VERSION() AS version, @@server_id AS server_id',
    );
    assert(versions[0], 'Server must return its identity.');
    assert.equal(versions[0].server_id, serverId, 'Connection must reach the spike-owned server.');
    console.log(`Dolt ${versions[0].version}; server PID ${child.pid}; port ${port}`);
    await run(db);
  } catch (error) {
    console.error(`Dolt server log: ${logPath}`);
    if (spawnError || exited) console.error(await readFile(logPath, 'utf8'));
    throw error;
  } finally {
    process.removeListener('SIGINT', onSigint);
    process.removeListener('SIGTERM', onSigterm);
    db?.destroy();
    if (!exited && !spawnError) {
      child.kill();
      const stopped = await Promise.race([
        closed.then(() => true), delay(5_000, false, { ref: false }),
      ]);
      if (!stopped) {
        child.kill('SIGKILL');
        await closed;
      }
    } else {
      await closed;
    }
    await log.close();
    console.log('Spike-owned Dolt server stopped.');
  }
}
