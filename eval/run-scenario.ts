import * as fs from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AgentTools } from '../agent/adapter.ts';
import { foundryClient, foundryConfig } from '../agent/node/foundry.ts';
import { loadInstructions } from '../agent/node/brief.ts';
import { Conversation, runTurn } from '../agent/loop.ts';
import { toolDefinitions } from '../agent/tools.ts';
import { createTranscript } from '../agent/node/transcript.ts';
import { ProjectSession } from '../core/session.ts';
import type { JournalFilesystem } from '../core/journal.ts';
import { agentRequest, authorTurn, checkAgentTurn } from './scenario.ts';
import { cleanupWorkspace, createFixtureRepository } from '../tests/support/workspace.ts';

const usage = `Usage: node eval/run-scenario.ts [--out <dir>] [--keep]

Runs the stage 4 scenario (scenario.ts) in a disposable workspace: the scripted author turn, then
the agent turn through the agent loop against the live model deployment (FOUNDRY_ENDPOINT,
FOUNDRY_DEPLOYMENT, and FOUNDRY_TENANT in the environment, as for agent/run.ts), then the checks.
Writes the agent's transcript to <dir>/agent-turn.md. --keep retains the workspace for inspection.`;

async function main(argv: readonly string[]): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  let outDir = fileURLToPath(new URL(`./runs/${today}-scenario`, import.meta.url));
  let keep = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--out') outDir = argv[++i]!;
    else if (arg === '--keep') keep = true;
    else return console.log(usage);
  }
  const config = foundryConfig();
  const filesystem = fs as unknown as JournalFilesystem;
  const { workspace } = await createFixtureRepository();
  console.log(`Workspace ${workspace.directory}`);
  try {
    const open = () => ProjectSession.openWritable(filesystem, workspace.repositoryDirectory);
    const author = await authorTurn(await open());
    console.log(`Author turn committed ${author.authorCommit}.`);

    await mkdir(outDir, { recursive: true });
    const transcript = await createTranscript({
      file: join(outDir, 'agent-turn.md'), echo: false,
      title: `# Scenario agent turn\n\nDeployment: ${config.deployment}\n\nAuthor commit: ${author.authorCommit}\n\nRequest: ${agentRequest}`,
    });
    const session = await open();
    const called: string[] = [];
    const result = await runTurn(new Conversation(), agentRequest, {
      client: foundryClient(config), tools: new AgentTools(session), definitions: toolDefinitions,
      instructions: loadInstructions(),
      onEvent: async (event) => {
        if (event.kind === 'toolCall') called.push(event.name);
        await transcript.onEvent(event);
      },
    });
    await transcript.finish(result);
    console.log(`Agent: ${result.text}`);
    console.log(`Tools: ${called.join(', ')}`);
    console.log(`Steps ${result.totals.steps}, input ${result.totals.inputTokens} (cached ${result.totals.cachedTokens}), output ${result.totals.outputTokens}.`);
    await checkAgentTurn(session, author, called);
    console.log('PASS: the agent turn meets every check.');
  } catch (error) {
    console.error(`FAIL: ${(error as Error).message}`);
    process.exitCode = 1;
  } finally {
    if (keep) console.log(`Kept ${workspace.directory}`);
    else await cleanupWorkspace(workspace);
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(`! ${(error as Error).message}`);
  process.exitCode = 1;
});
