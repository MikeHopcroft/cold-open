import * as fs from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openRepository } from '../core/git-storage.ts';
import { ProjectSession } from '../core/session.ts';
import type { JournalFilesystem } from '../core/journal.ts';
import { cleanupWorkspace, createFixtureRepository } from '../tests/support/workspace.ts';
import { AgentTools } from '../agent/adapter.ts';
import { ContentFilterError, foundryClient, foundryConfig } from '../agent/node/foundry.ts';
import { loadInstructions } from '../agent/node/brief.ts';
import { RateLimiter } from '../agent/limiter.ts';
import { Conversation, runTurn } from '../agent/loop.ts';
import type { ModelClient, Totals } from '../agent/loop.ts';
import { readQuota } from '../agent/node/quota.ts';
import { toolDefinitions } from '../agent/tools.ts';
import { createTranscript } from '../agent/node/transcript.ts';
import { checkEdit } from './check-edits.ts';
import { checkRead, editCards, loadFixture, readCards, requests } from './regression.ts';

/**
 * Runs regression cards through the agent loop. Read cards get a read-only
 * session on the fixture; each edit card gets its own disposable workspace,
 * checked file by file and then removed. Each card's final answer is
 * requested as JSON in the card's answer shape, so the regression checks
 * apply unchanged. Cards run in parallel; a rate limiter keeps requests within
 * the deployment's quota.
 */

const fixtureDirectory = fileURLToPath(new URL('../fixtures/earnest', import.meta.url));

export interface CardOutcome {
  readonly id: string;
  /** FILTERED: the deployment's content filter blocked a request or response; ERROR: anything else that stopped the card. */
  readonly status: 'PASS' | 'FAIL' | 'FILTERED' | 'ERROR';
  readonly reason?: string;
  readonly answer?: unknown;
  readonly seconds: number;
  readonly totals?: Totals;
}

/** The instruction that asks for the card's answer in its JSON shape; it goes with the instructions, not the request. */
export function answerFormat(id: string): string {
  const read = readCards.find((card) => card.id === id);
  if (read) {
    return `When you have the answer, reply with only a JSON value of this shape and nothing else: ${read.shape}. `
      + 'Copy addresses exactly from tool results.';
  }
  return 'When you are done, reply with only this JSON and nothing else: {"refused": true} if the change could not be '
    + 'made with the available tools, otherwise {"refused": false}.';
}

/**
 * The model's instructions for a card: the brief, then the answer format. The
 * format stays out of the user message, which is only the writer's request:
 * appended to some requests, it tripped Azure's prompt-injection filter.
 */
export function cardInstructions(id: string): string {
  return `${loadInstructions()}\n\n## Answer format\n\n${answerFormat(id)}`;
}

/** The JSON value in a final answer, allowing a fenced code block around it. */
export function parseAnswer(text: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  try {
    return JSON.parse((fenced ? fenced[1]! : text).trim());
  } catch {
    return undefined;
  }
}

export interface RunOptions {
  readonly client: ModelClient;
  readonly cards: readonly string[];
  readonly outDir: string;
  readonly concurrency?: number;
  readonly maxSteps?: number;
  readonly onCard?: (outcome: CardOutcome) => void;
}

async function runCard(id: string, options: RunOptions, fixture: ReturnType<typeof loadFixture>): Promise<CardOutcome> {
  const started = Date.now();
  const read = readCards.find((card) => card.id === id);
  const workspace = read ? undefined : (await createFixtureRepository()).workspace;
  try {
    const session = workspace
      ? await openRepository(fs as unknown as JournalFilesystem, workspace.repositoryDirectory)
      : await ProjectSession.open(fs.promises, fixtureDirectory);
    const transcript = await createTranscript({ file: join(options.outDir, `${id}.md`), title: `# ${id}\n\n${requests[id]}` });
    const result = await runTurn(new Conversation(), requests[id]!, {
      client: options.client, tools: new AgentTools(session), definitions: toolDefinitions, instructions: cardInstructions(id),
      onEvent: transcript.onEvent, ...(options.maxSteps ? { maxSteps: options.maxSteps } : {}),
    });
    await transcript.finish(result);
    const seconds = Math.round((Date.now() - started) / 100) / 10;
    if (result.stopped !== 'done') return { id, status: 'FAIL', reason: 'no answer within the step limit', seconds, totals: result.totals };
    const answer = parseAnswer(result.text);
    let reason: string | null;
    if (read) {
      reason = answer === undefined ? 'the answer is not JSON' : checkRead(read, answer, fixture);
    } else {
      const edit = await checkEdit(id, workspace!.repositoryDirectory);
      reason = edit.passed ? null : `files differ from "${edit.name}": ${edit.diff.join(', ')}`;
      const card = editCards.find((item) => item.id === id);
      reason ??= card?.check?.(answer) ?? null;
    }
    return { id, status: reason ? 'FAIL' : 'PASS', ...(reason ? { reason } : {}), answer, seconds, totals: result.totals };
  } catch (error) {
    const status = error instanceof ContentFilterError ? 'FILTERED' : 'ERROR';
    return { id, status, reason: (error as Error).message, seconds: Math.round((Date.now() - started) / 100) / 10 };
  } finally {
    if (workspace) await cleanupWorkspace(workspace);
  }
}

/** Runs the cards with a fixed number in flight; outcomes are returned in card order. */
export async function runCards(options: RunOptions): Promise<CardOutcome[]> {
  await mkdir(options.outDir, { recursive: true });
  const fixture = loadFixture();
  const outcomes: CardOutcome[] = [];
  let next = 0;
  const worker = async () => {
    while (next < options.cards.length) {
      const id = options.cards[next++]!;
      const outcome = await runCard(id, options, fixture);
      outcomes.push(outcome);
      options.onCard?.(outcome);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, options.concurrency ?? 4) }, worker));
  return options.cards.map((id) => outcomes.find((outcome) => outcome.id === id)!);
}

/** A markdown summary: one row per card, then totals. */
export function summarize(outcomes: readonly CardOutcome[], extra: readonly string[] = []): string {
  const sum = (key: keyof Totals) => outcomes.reduce((total, outcome) => total + (outcome.totals?.[key] ?? 0), 0);
  const passed = outcomes.filter((outcome) => outcome.status === 'PASS').length;
  const others = (['FILTERED', 'ERROR'] as const).map((status) => [status, outcomes.filter((outcome) => outcome.status === status).length] as const)
    .filter(([, count]) => count > 0).map(([status, count]) => `${count} ${status.toLowerCase()}`);
  const rows = outcomes.map((outcome) => `| ${outcome.id} | ${outcome.status} | ${outcome.totals?.steps ?? ''} | `
    + `${outcome.totals?.toolCalls ?? ''} | ${outcome.totals?.inputTokens ?? ''} | ${outcome.totals?.cachedTokens ?? ''} | `
    + `${outcome.totals?.outputTokens ?? ''} | ${outcome.seconds} | ${(outcome.reason ?? '').replace(/\|/g, '\\|')} |`);
  return [
    `**${passed} of ${outcomes.length} passed${others.length ? ` (${others.join(', ')})` : ''}.**`, '',
    '| Card | Result | Steps | Tool calls | Input | Cached | Output | Seconds | Reason |',
    '| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |',
    ...rows, '',
    `Totals: ${sum('steps')} model calls, ${sum('toolCalls')} tool calls; input ${sum('inputTokens')} tokens `
    + `(cached ${sum('cachedTokens')}), output ${sum('outputTokens')} (reasoning ${sum('reasoningTokens')}).`,
    ...extra,
  ].join('\n');
}

const usage = `Usage: node eval/run-agent.ts [--out <dir>] [--only A1,H5,...] [--reads | --edits]
       [--runs <n>] [--concurrency <n>] [--target <percent>] [--max-steps <n>]

Runs regression cards through the agent loop against FOUNDRY_ENDPOINT / FOUNDRY_DEPLOYMENT (FOUNDRY_TENANT
optional), set in the environment only. The deployment's quotas are read with az; the limiter aims at
--target percent of them (default 80). --runs repeats the cards into run-1, run-2, ... for cost medians.`;

async function main(argv: readonly string[]): Promise<void> {
  const today = new Date().toISOString().slice(0, 10);
  let outDir = fileURLToPath(new URL(`./runs/${today}-agent-regression`, import.meta.url));
  let cards = [...readCards.map((card) => card.id), ...editCards.map((card) => card.id)];
  let runs = 1;
  let concurrency = 4;
  let target = 80;
  let maxSteps: number | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--out') outDir = argv[++i]!;
    else if (arg === '--only') cards = argv[++i]!.split(',').map((id) => id.trim());
    else if (arg === '--reads') cards = readCards.map((card) => card.id);
    else if (arg === '--edits') cards = editCards.map((card) => card.id);
    else if (arg === '--runs') runs = Number(argv[++i]);
    else if (arg === '--concurrency') concurrency = Number(argv[++i]);
    else if (arg === '--target') target = Number(argv[++i]);
    else if (arg === '--max-steps') maxSteps = Number(argv[++i]);
    else return console.log(usage);
  }
  const unknown = cards.filter((id) => !requests[id]);
  if (unknown.length) throw new Error(`Unknown card(s): ${unknown.join(', ')}`);
  const config = foundryConfig();
  const quota = await readQuota(config);
  const limits = quota ?? { tokensPerMinute: 100_000, requestsPerMinute: 100 };
  const limiter = new RateLimiter({
    tokensPerMinute: Math.floor(limits.tokensPerMinute * target / 100),
    requestsPerMinute: Math.floor(limits.requestsPerMinute * target / 100),
  });
  const client = foundryClient(config, { limiter });
  console.log(`Quota ${quota ? '' : '(defaults; az lookup failed) '}${limits.tokensPerMinute} tokens and `
    + `${limits.requestsPerMinute} requests per minute; aiming at ${target}%. ${cards.length} card(s) x ${runs} run(s), ${concurrency} at a time.`);
  for (let run = 1; run <= runs; run++) {
    const folder = runs > 1 ? join(outDir, `run-${run}`) : outDir;
    const started = Date.now();
    const outcomes = await runCards({
      client, cards, outDir: folder, concurrency, ...(maxSteps ? { maxSteps } : {}),
      onCard: (outcome) => console.log(`${outcome.id.padEnd(4)} ${outcome.status}${outcome.reason ? `: ${outcome.reason}` : ''} `
        + `(${outcome.seconds}s, ${outcome.totals?.inputTokens ?? 0} input tokens)`),
    });
    const answers = Object.fromEntries(outcomes.map((outcome) => [outcome.id, outcome.answer]));
    await writeFile(join(folder, 'answers.json'), `${JSON.stringify(answers, null, 2)}\n`);
    const summary = summarize(outcomes, [
      `Elapsed ${Math.round((Date.now() - started) / 1000)} s; deployment ${config.deployment}; concurrency ${concurrency}; `
      + `limiter at ${target}% of ${limits.tokensPerMinute} tokens/min: waited ${Math.round(limiter.stats.waitedMs / 1000)} s `
      + `over ${limiter.stats.waits} request(s); ${client.stats.throttles} throttled (429), ${client.stats.serverErrors} server errors.`,
    ]);
    await writeFile(join(folder, 'summary.md'), `# Agent regression run${runs > 1 ? ` ${run}` : ''}\n\n${summary}\n`);
    console.log(`\n${summary}\n`);
  }
}

const invoked = process.argv[1] ? resolve(process.argv[1]).toLowerCase() : '';
if (invoked === fileURLToPath(import.meta.url).toLowerCase()) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`! ${(error as Error).message}`);
    process.exitCode = 1;
  });
}
