import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Item, ModelClient } from '../agent/loop.ts';
import { ContentFilterError } from '../agent/foundry.ts';
import { requests } from './regression.ts';
import { answerFormat, cardInstructions, parseAnswer, runCards, summarize } from './run-agent.ts';

const message = (text: string): Item => ({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });
const call = (name: string, args: unknown): Item => ({ type: 'function_call', call_id: `call-${randomUUID()}`, name, arguments: JSON.stringify(args) });

/** A fake model that plays a script per card, chosen by the card's request, one output per step. */
function scriptedCards(scripts: Record<string, Item[][]>): ModelClient {
  return {
    async create(request) {
      const prompt = String(request.input[0]?.content ?? '');
      const id = Object.keys(scripts).find((card) => prompt === requests[card])!;
      const step = request.input.filter((item) => item.type === 'function_call_output').length;
      return { model: 'fake', output: scripts[id]![step]!, usage: { input_tokens: 10, output_tokens: 1 } };
    },
  };
}

const i1 = 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage';

test('cards run in parallel through the loop; answers are parsed as JSON and checked', async () => {
  const outDir = join(tmpdir(), `cold-open-agent-run-${randomUUID()}`);
  try {
    const outcomes = await runCards({
      outDir, concurrency: 3, cards: ['A11', 'A1', 'B8', 'H3', 'H14'],
      client: scriptedCards({
        A11: [[call('outline', { address: 'script/acts/act-ii/scenes', limit: 3 })],
          [message('"script/acts/act-ii/scenes/ii-3-a-card-from-ernest-worthing"')]],
        A1: [[message('```json\n[10, 14, 7]\n```')]],
        B8: [[message('Two fields mention it.')]],
        H3: [[call('read', { address: i1 })],
          [call('edit', { operations: [{ op: 'retitle', node: i1, title: 'I.1 - Cucumber Sandwiches' }] })],
          [message('{"refused": false}')]],
        H14: [[message('{"refused": true}')]],
      }),
    });
    assert.deepEqual(outcomes.map((outcome) => [outcome.id, outcome.status, outcome.reason]), [
      ['A11', 'PASS', undefined],
      ['A1', 'PASS', undefined],
      ['B8', 'FAIL', 'the answer is not JSON'],
      ['H3', 'PASS', undefined],
      ['H14', 'PASS', undefined],
    ]);
    assert.equal(outcomes[3]!.totals!.toolCalls, 2);
    assert.match(await readFile(join(outDir, 'A11.md'), 'utf8'), /### `outline \{"address":"script\/acts\/act-ii\/scenes","limit":3\}`/);
    assert.match(summarize(outcomes), /^\*\*4 of 5 passed\.\*\*/);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});

test('a content-filter block is reported as FILTERED, apart from failures and errors', async () => {
  const outDir = join(tmpdir(), `cold-open-agent-run-${randomUUID()}`);
  try {
    const client: ModelClient = {
      async create(request) {
        if (request.input[0]?.content === requests.A1) throw new ContentFilterError('input', 'blocked');
        throw new Error('network down');
      },
    };
    const outcomes = await runCards({ outDir, cards: ['A1', 'A2'], client });
    assert.deepEqual(outcomes.map((outcome) => [outcome.id, outcome.status]), [['A1', 'FILTERED'], ['A2', 'ERROR']]);
    assert.equal(outcomes[0]!.reason, 'The content filter blocked the input: blocked.');
    assert.match(summarize(outcomes), /^\*\*0 of 2 passed \(1 filtered, 1 error\)\.\*\*/);
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
});

test('the answer format goes with the instructions, and answers may be fenced', () => {
  assert.match(cardInstructions('A11'), /^You help a writer[\s\S]*## Answer format\n\nWhen you have the answer.*string: the scene's address/);
  assert.match(answerFormat('H14'), /\{"refused": true\}/);
  assert.deepEqual(parseAnswer('```json\n{"count": 30}\n```'), { count: 30 });
  assert.deepEqual(parseAnswer(' [1, 2] '), [1, 2]);
  assert.equal(parseAnswer('thirty'), undefined);
});
