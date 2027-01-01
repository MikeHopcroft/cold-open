import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { RateLimiter } from '../../agent/limiter.ts';
import { Conversation, runTurn } from '../../agent/loop.ts';
import type { ModelClient } from '../../agent/loop.ts';
import { loadInstructions } from '../../agent/node/brief.ts';
import { foundryClient, foundryConfig } from '../../agent/node/foundry.ts';
import { createTranscript } from '../../agent/node/transcript.ts';
import { projectFiles } from '../../core/files.ts';
import { defaultSchema } from '../../core/project.ts';
import { checkEdit } from '../../eval/check-edits.ts';
import { cardInstructions, parseAnswer } from '../../eval/run-agent.ts';
import { checkRead, editCards, loadFixture, readCards, requests } from '../../eval/regression.ts';
import { runTask, tasks } from './tasks.ts';
import { earnest } from './test-support.ts';
import { toProject, Workspace, workspaceTools } from './workspace.ts';

/**
 * Runs the real model, which costs tokens. It needs the settings described in
 * agent/node/foundry.ts, and `az login`.
 *
 *   node experiment.ts <folder for transcripts> cards H18 A1 ...
 *   node experiment.ts <folder for transcripts> tasks rename directions combine
 */

const [folder, what, ...names] = process.argv.slice(2);
if (!folder || !what) throw new Error('Usage: node experiment.ts <folder> cards|tasks <names>');
await mkdir(folder, { recursive: true });

/**
 * TOKENS_PER_MINUTE is the deployment's quota. agent/node/quota.ts can look it up,
 * but takes minutes for someone who can see many subscriptions.
 */
function realModel(): ModelClient {
  const quota = Number(process.env.TOKENS_PER_MINUTE ?? 100_000);
  return foundryClient(foundryConfig(), { maxOutputTokens: 6000, limiter: new RateLimiter({
    tokensPerMinute: Math.floor(quota * 0.8), requestsPerMinute: 80,
  }) });
}

/** One regression card, in a workspace made from a draft. */
async function card(client: ModelClient, id: string): Promise<string> {
  const start = await earnest();
  const workspace = new Workspace(start);
  const transcript = await createTranscript({ file: join(folder!, `${id}.md`), title: `# ${id}\n\n${requests[id]}` });
  const turn = await runTurn(new Conversation(), requests[id]!, {
    client, tools: workspace.tools, definitions: workspaceTools, instructions: cardInstructions(id), onEvent: transcript.onEvent,
  });
  await transcript.finish(turn);
  const answer = parseAnswer(turn.text);
  let problem: string | null;
  const reading = readCards.find((each) => each.id === id);
  if (reading) problem = checkRead(reading, answer, loadFixture());
  else {
    // Through the draft's form and back, as landing would.
    const files = join(folder!, `${id}-project`);
    for (const [path, text] of projectFiles(toProject(workspace.result('Agent')), defaultSchema)) {
      await mkdir(dirname(join(files, path)), { recursive: true });
      await writeFile(join(files, path), text);
    }
    const { passed, diff } = await checkEdit(id, files);
    problem = passed ? editCards.find((each) => each.id === id)?.check?.(answer) ?? null : diff.join(', ');
  }
  return `${id} ${problem ? `FAIL: ${problem}` : 'PASS'}; ${turn.totals.steps} steps, ${turn.totals.inputTokens} input tokens `
    + `(${turn.totals.cachedTokens} cached), ${turn.totals.outputTokens} output`;
}

const client = realModel();
if (what === 'tasks') {
  for (const name of names) console.log(await runTask(client, tasks[name]!, name, folder));
  process.exit();
}
if (what === 'cards') for (const id of names) console.log(await card(client, id));
