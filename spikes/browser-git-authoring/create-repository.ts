import { createFixtureRepository } from './workspace.ts';

const { workspace, initialCommit } = await createFixtureRepository();
console.log(JSON.stringify({ ...workspace, initialCommit }, null, 2));
console.log('Workspace retained for inspection. No automatic cleanup is performed.');
