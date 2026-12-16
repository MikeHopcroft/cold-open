import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { memfs } from 'memfs';
import { createFixtureRepository } from './workspace.ts';

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--memory')) {
  throw new Error('Usage: create-repository.ts [--memory]');
}
if (args[0] === '--memory') {
  const { fs } = memfs();
  const temporaryRoot = join(tmpdir(), 'cold-open-authoring-memory');
  await fs.promises.mkdir(temporaryRoot, { recursive: true });
  const { workspace, initialCommit } = await createFixtureRepository({ fs, temporaryRoot });
  console.log(JSON.stringify({ backend: 'memory', ...workspace, initialCommit }, null, 2));
  console.log('Memory workspace is discarded when this process exits; no disk repository was created.');
} else {
  const { workspace, initialCommit } = await createFixtureRepository();
  console.log(JSON.stringify({ backend: 'disk', ...workspace, initialCommit }, null, 2));
  console.log('Workspace retained for inspection. No automatic cleanup is performed.');
}
