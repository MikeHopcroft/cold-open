import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

// core/ and the shared agent code must run in browsers and in Node, so
// tsconfig.core.json gives them neither DOM nor Node types; core/env.d.ts declares
// the few globals both provide. These checks type-check probe files under that
// configuration to confirm the boundary holds.

const repository = fileURLToPath(new URL('../', import.meta.url));
const tsc = join(repository, 'node_modules', 'typescript', 'bin', 'tsc');

async function typecheck(t: { after(fn: () => Promise<void>): void }, source: string) {
  const directory = await mkdtemp(join(tmpdir(), 'cold-open-boundary-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  await writeFile(join(directory, 'probe.ts'), source);
  await writeFile(join(directory, 'package.json'), JSON.stringify({ type: 'module' }));
  await writeFile(join(directory, 'tsconfig.json'), JSON.stringify({
    extends: join(repository, 'tsconfig.core.json'),
    include: ['probe.ts', join(repository, 'core', 'env.d.ts')],
  }));
  const result = spawnSync(process.execPath, [tsc, '-p', directory], { encoding: 'utf8', timeout: 60_000 });
  assert.ifError(result.error);
  return { status: result.status, errors: [...result.stdout.matchAll(/error (TS\d+)/g)].map((match) => match[1]) };
}

test('core code may use the globals that browsers and Node share', async (t) => {
  const { status, errors } = await typecheck(t, [
    'export const copy = structuredClone({ a: 1 });',
    'export const id: string = crypto.randomUUID();',
    "export const text = new TextDecoder('utf-8', { fatal: true }).decode(new TextEncoder().encode('x'));",
    'setTimeout(() => {}, 1);',
  ].join('\n'));
  assert.deepEqual(errors, []);
  assert.equal(status, 0);
});

test('core code may not use Node modules, Node globals, or the DOM', async (t) => {
  const { status, errors } = await typecheck(t, [
    "import { readFile } from 'node:fs/promises';",
    "export const data = Buffer.from('x');",
    'export const title = document.title;',
    'export { readFile };',
  ].join('\n'));
  assert.notEqual(status, 0);
  assert.deepEqual(errors, ['TS2591', 'TS2591', 'TS2584']);
});
