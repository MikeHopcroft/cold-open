import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

/**
 * Per-card cost across repeated runs: calls and output tokens from each run's
 * transcripts (<card>.md), with the median and range per card and the total
 * of medians. A single run per card is a noisy measure; compare medians.
 *
 *   node spikes/browser-git-authoring/eval/run-stats.ts <run folder> [<run folder> ...]
 */

interface Cost {
  readonly calls: number;
  readonly tokens: number;
}

export function transcriptCost(text: string): Cost {
  const calls = text.match(/^### /gm)?.length ?? 0;
  const tokens = [...text.matchAll(/(\d+) tokens/g)].reduce((sum, match) => sum + Number(match[1]), 0);
  return { calls, tokens };
}

export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2);
}

const folders = process.argv.slice(2);
if (!folders.length) throw new Error('Usage: run-stats.ts <run folder> [<run folder> ...]');
const costs = new Map<string, Cost[]>();
for (const folder of folders) {
  for (const name of readdirSync(folder).filter((file) => /^[A-H]\d+\.md$/.test(file))) {
    const card = basename(name, '.md');
    costs.set(card, [...(costs.get(card) ?? []), transcriptCost(readFileSync(join(folder, name), 'utf8'))]);
  }
}
const order = (card: string) => [card.charCodeAt(0), Number(card.slice(1))] as const;
const cards = [...costs.keys()].sort((a, b) => order(a)[0] - order(b)[0] || order(a)[1] - order(b)[1]);
console.log(['card', 'runs', 'calls (median)', 'tokens (median)', 'tokens (min-max)', 'tokens per run'].join('\t'));
let total = 0;
for (const card of cards) {
  const runs = costs.get(card)!;
  const tokens = runs.map((run) => run.tokens);
  total += median(tokens);
  console.log([card, runs.length, median(runs.map((run) => run.calls)), median(tokens),
    `${Math.min(...tokens)}-${Math.max(...tokens)}`, tokens.join(' ')].join('\t'));
}
console.log(`total of medians: ${total} tokens`);
