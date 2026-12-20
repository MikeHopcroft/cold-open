import { appendFile, writeFile } from 'node:fs/promises';
import { getEncoding } from 'js-tiktoken';
import type { LoopEvent, TurnResult } from '../loop.ts';

/**
 * Agent-run transcripts in the console's format: each tool call as a heading
 * with its JSON result and "<n> chars, <m> tokens" (o200k_base), so
 * eval/run-stats.ts reads them, plus one line per model call with its usage.
 * Usage lines avoid "<n> tokens" so they are not counted as tool output.
 */

const encoding = getEncoding('o200k_base');

export interface Transcript {
  record(text: string): Promise<void>;
  onEvent(event: LoopEvent): Promise<void>;
  finish(result: TurnResult): Promise<void>;
}

export async function createTranscript(options: { file?: string; echo?: boolean; title: string }): Promise<Transcript> {
  if (options.file) await writeFile(options.file, '');
  const record = async (text: string) => {
    if (options.echo) console.log(text);
    if (options.file) await appendFile(options.file, `${text}\n\n`);
  };
  await record(options.title);
  return {
    record,
    async onEvent(event) {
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
    },
    async finish(result) {
      const { totals } = result;
      await record(`## Answer\n\n${result.stopped === 'done' ? result.text : `(stopped after ${totals.steps} steps without an answer)`}`);
      await record(`## Totals\n\nSteps ${totals.steps}, tool calls ${totals.toolCalls}; model input ${totals.inputTokens} `
        + `(cached ${totals.cachedTokens}), output ${totals.outputTokens} (reasoning ${totals.reasoningTokens}).`);
    },
  };
}
