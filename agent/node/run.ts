import * as fs from 'node:fs';
import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openRepository } from '../../core/git-storage.ts';
import { ProjectSession } from '../../core/session.ts';
import type { JournalFilesystem } from '../../core/journal.ts';
import { AgentTools } from '../adapter.ts';
import { Conversation, runTurn } from '../loop.ts';
import { toolDefinitions } from '../tools.ts';
import { loadInstructions } from './brief.ts';
import { foundryClient, foundryConfig } from './foundry.ts';
import { createTranscript } from './transcript.ts';

const usage = `Usage: node agent/node/run.ts [--dir <repo>] [--writable] [--transcript <file>] [--max-steps <n>] <request>

Runs one request through the agent loop against a model deployment in an Azure AI Foundry project,
signed in with az login. Set FOUNDRY_ENDPOINT and FOUNDRY_DEPLOYMENT (and FOUNDRY_TENANT if needed)
in the environment; they are never written to disk. Without --dir it reads fixtures/earnest.
Without --writable the session is read-only; --writable requires a disposable repository outside
the ColdOpen checkout, for example from node spikes/browser-git-authoring/create-repository.ts.`;

const checkout = fileURLToPath(new URL('../../', import.meta.url)).replace(/[\\/]$/, '');

async function main(argv: readonly string[]): Promise<void> {
  let dir = fileURLToPath(new URL('../../fixtures/earnest', import.meta.url));
  let writable = false;
  let transcriptFile: string | undefined;
  let maxSteps: number | undefined;
  const words: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--dir') dir = argv[++i]!;
    else if (arg === '--writable') writable = true;
    else if (arg === '--transcript') transcriptFile = argv[++i]!;
    else if (arg === '--max-steps') maxSteps = Number(argv[++i]);
    else if (arg === '--help') return console.log(usage);
    else words.push(arg);
  }
  const request = words.join(' ').trim();
  if (!request) return console.log(usage);
  const config = foundryConfig();

  let session: ProjectSession;
  if (writable) {
    // Never edit the committed fixture or anything else inside the ColdOpen checkout.
    const target = await realpath(resolve(dir));
    const inside = relative(await realpath(checkout), target);
    if (!isAbsolute(inside) && !inside.startsWith('..')) {
      throw new Error(`Refusing --writable inside the ColdOpen checkout: ${target}. Use a disposable repository.`);
    }
    session = await openRepository(fs as unknown as JournalFilesystem, target);
  } else {
    session = await ProjectSession.open(fs.promises, dir);
  }

  const transcript = await createTranscript({
    echo: true, title: `# Agent run\n\nDeployment: ${config.deployment}\n\nRequest: ${request}`,
    ...(transcriptFile ? { file: transcriptFile } : {}),
  });
  const result = await runTurn(new Conversation(), request, {
    client: foundryClient(config), tools: new AgentTools(session), definitions: toolDefinitions,
    instructions: loadInstructions(), onEvent: transcript.onEvent, ...(maxSteps ? { maxSteps } : {}),
  });
  await transcript.finish(result);
  if (result.stopped !== 'done') process.exitCode = 1;
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(`! ${(error as Error).message}`);
  process.exitCode = 1;
});
