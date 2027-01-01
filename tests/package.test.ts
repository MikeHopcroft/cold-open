import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { LocalPostgres } from '../dev/postgres.ts';

const repository = fileURLToPath(new URL('../', import.meta.url));

/**
 * npm's JavaScript entry point, run with Node directly: Node refuses to spawn
 * npm.cmd on Windows without a shell, and a shell would need its own quoting.
 * npm sets npm_execpath when it runs a script; otherwise look where Node's
 * installers put npm on Windows and on macOS and Linux.
 */
function findNpmCli(): string {
  const node = dirname(process.execPath);
  const candidates = [
    process.env.npm_execpath,
    join(node, 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(node, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  const found = candidates.find((path) => path && basename(path) === 'npm-cli.js' && existsSync(path));
  assert(found, `npm-cli.js not found; tried ${candidates.filter(Boolean).join(', ')}`);
  return found;
}

const npmCli = findNpmCli();

function run(command: string, args: string[], cwd: string) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    timeout: 60_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, `${command} ${args.join(' ')}\n${result.stdout}\n${result.stderr}`);
  return result.stdout.trim();
}

/** The server needs a database, which is not part of the package. */
let postgres: LocalPostgres;
before(async () => { postgres = await LocalPostgres.create(); });
after(async () => { await postgres.remove(); });

test('the packed package installs and runs outside the repository', { timeout: 120_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'cold-open-package-'));
  t.after(() => rm(directory, { recursive: true, force: true }));

  run(process.execPath, [npmCli, 'pack', '--ignore-scripts', '--pack-destination', directory], repository);
  const tarball = (await readdir(directory)).find((name) => name.endsWith('.tgz'));
  assert(tarball);
  run(process.execPath, [npmCli,
    'install', '--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund',
    '--package-lock=false', join(directory, tarball),
  ], directory);

  const installed = join(directory, 'node_modules', 'cold-open');
  assert.deepEqual((await readdir(installed)).sort(), ['LICENSE', 'README.md', 'dist', 'package.json']);
  const output = await readdir(join(installed, 'dist'));
  assert(output.includes('client'));
  assert(!output.some((name) => name.includes('.test.')));

  const cli = process.platform === 'win32'
    ? join(installed, 'dist', 'server', 'cli.js')
    : join(directory, 'node_modules', '.bin', 'cold-open');
  assert.match(run(process.execPath, [cli, '--help'], directory), /Usage: cold-open/);
  assert.equal(run(process.execPath, [cli, '--version'], directory), '0.0.1');
  for (const port of ['-1', '65536', 'abc']) {
    const invalid = spawnSync(process.execPath, [cli, `--port=${port}`], {
      cwd: directory, encoding: 'utf8', timeout: 10_000,
    });
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /--port must be an integer/);
  }

  const { DATABASE_URL: _, ...without } = process.env;
  const undecided = spawnSync(process.execPath, [cli, '--port', '0'], { cwd: directory, encoding: 'utf8', timeout: 10_000, env: without });
  assert.equal(undecided.status, 1);
  assert.match(undecided.stderr, /Set DATABASE_URL/);

  const env = { ...process.env, DATABASE_URL: postgres.url };
  const child = spawn(process.execPath, [cli, '--port', '0'], {
    cwd: directory, env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      await exited;
    }
  });

  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CLI startup timed out.')), 10_000);
    let stdout = '';
    let stderr = '';
    child.stderr.on('data', (data: Buffer) => { stderr += data.toString(); });
    child.stdout.on('data', (data: Buffer) => {
      stdout += data.toString();
      const match = /http:\/\/127\.0\.0\.1:\d+/.exec(stdout);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`CLI exited with ${code}: ${stderr}`));
    });
  });

  const response = await fetch(url);
  assert.equal(response.status, 200);
  const html = await response.text();
  const asset = /src="([^"]+\.js)"/.exec(html)?.[1];
  assert(asset);
  const javascript = await fetch(new URL(asset, url));
  assert.equal(javascript.status, 200);
  assert.match(await javascript.text(), /not ready for writing projects/);

  for (let tries = 0; tries < 100 && (await fetch(`${url}/api/projects`)).status !== 200; tries++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(await (await fetch(`${url}/api/projects`)).json(), []);

  const occupied = spawnSync(process.execPath, [cli, '--port', new URL(url).port], {
    cwd: directory, encoding: 'utf8', timeout: 10_000, env,
  });
  assert.equal(occupied.status, 1);
  assert.match(occupied.stderr, /already in use/);

  child.kill('SIGTERM');
  const [code, signal] = await exited;
  if (process.platform === 'win32') {
    // Windows cannot deliver SIGTERM to another process; kill() terminates it
    // outright, so the CLI's graceful shutdown can only be checked elsewhere.
    assert.deepEqual([code, signal], [null, 'SIGTERM']);
  } else {
    assert.deepEqual([code, signal], [0, null]);
  }
});
