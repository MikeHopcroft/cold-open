import * as fs from 'node:fs';
import { appendFile, realpath, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getEncoding } from 'js-tiktoken';
import { ProjectSession } from '../api.ts';
import type { JournalFilesystem } from '../journal.ts';
import { AgentTools } from './adapter.ts';
import { foundryClient, foundryConfig } from './foundry.ts';
import { loadInstructions } from './instructions.ts';
import { Conversation, runTurn } from './loop.ts';
import type { LoopEvent } from './loop.ts';
import { toolDefinitions } from './tools.ts';

const usage = `Usage: node spikes/browser-git-authoring/agent/run.ts [--dir <repo>] [--writable] [--transcript <file>] [--max-steps <n>] <request>

Runs one request through the agent loop against a model deployment in an Azure AI Foundry project,
signed in with az login. Set FOUNDRY_ENDPOINT and FOUNDRY_DEPLOYMENT (and FOUNDRY_TENANT if needed)
in the environment; they are never written to disk. Without --writable the session is read-only;
--writable requires a disposable repository from explore.ts --new-workspace.`;

const checkout = fileURLToPath(new URL('../../../', import.meta.url)).replace(/[\\/]$/, '');

async function main(argv: readonly string[]): Promise<void> {
  let dir = fileURLToPath(new URL('../fixture', import.meta.url));
  let writable = false;
  let transcript: string | undefined;
  let maxSteps: number | undefined;
  const words: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--dir') dir = argv[++i]!;
    else if (arg === '--writable') writable = true;
    else if (arg === '--transcript') transcript = argv[++i]!;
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
      throw new Error(`Refusing --writable inside the ColdOpen checkout: ${target}. Use explore.ts --new-workspace.`);
    }
    session = await ProjectSession.openWritable(fs as unknown as JournalFilesystem, target);
  } else {
    session = await ProjectSession.open(fs.promises, dir);
  }

  const encoding = getEncoding('o200k_base');
  const record = async (text: string) => {
    console.log(text);
    if (transcript) await appendFile(transcript, `${text}\n\n`);
  };
  if (transcript) await writeFile(transcript, '');
  await record(`# Agent run\n\nDeployment: ${config.deployment}\n\nRequest: ${request}`);
  const onEvent = async (event: LoopEvent) => {
    if (event.kind === 'response') {
      const usage = event.usage;
      await record(`Step ${event.step}: ${event.model ?? 'model'}; input ${usage?.input_tokens ?? 0} (cached `
        + `${usage?.input_tokens_details?.cached_tokens ?? 0}), output ${usage?.output_tokens ?? 0} (reasoning `
        + `${usage?.output_tokens_details?.reasoning_tokens ?? 0})`);
    } else {
      const json = JSON.stringify(event.result);
      await record(`### \`${event.name} ${event.args}\`\n\n\`\`\`json\n${JSON.stringify(event.result, null, 2)}\n\`\`\`\n\n`
        + `${json.length} chars, ${encoding.encode(json).length} tokens`);
    }
  };
  const result = await runTurn(new Conversation(), request, {
    client: foundryClient(config), tools: new AgentTools(session), definitions: toolDefinitions,
    instructions: loadInstructions(), onEvent, ...(maxSteps ? { maxSteps } : {}),
  });
  const { totals } = result;
  await record(`## Answer\n\n${result.stopped === 'done' ? result.text : `(stopped after ${totals.steps} steps without an answer)`}`);
  await record(`## Totals\n\nSteps ${totals.steps}, tool calls ${totals.toolCalls}; model input ${totals.inputTokens} `
    + `(cached ${totals.cachedTokens}), output ${totals.outputTokens} (reasoning ${totals.reasoningTokens}).`);
  if (result.stopped !== 'done') process.exitCode = 1;
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error(`! ${(error as Error).message}`);
  process.exitCode = 1;
});
