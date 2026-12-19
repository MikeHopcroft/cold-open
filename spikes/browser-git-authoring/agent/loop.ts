import type { AgentTools } from './adapter.ts';
import type { FunctionTool } from './tools.ts';

/**
 * Our agent loop over the Responses API, with history kept here (store:
 * false): each step sends the instructions, tools, and the whole history; the
 * model's output items are appended to the history, each function call is run
 * through the adapter in order, and its output is appended for the next step.
 * The turn ends when a response makes no function calls.
 */

/** A Responses item, kept opaque except for the fields the loop reads. */
export type Item = Record<string, unknown> & { readonly type?: string };

export interface Usage {
  readonly input_tokens: number;
  readonly output_tokens: number;
  readonly input_tokens_details?: { readonly cached_tokens?: number };
  readonly output_tokens_details?: { readonly reasoning_tokens?: number };
}

export interface ModelRequest {
  readonly instructions: string;
  readonly tools: readonly FunctionTool[];
  readonly input: readonly Item[];
}

export interface ModelResponse {
  readonly model?: string | undefined;
  readonly output: readonly Item[];
  readonly usage?: Usage | undefined;
}

/** The one call the loop needs from a model service; tests use a scripted fake. */
export interface ModelClient {
  create(request: ModelRequest): Promise<ModelResponse>;
}

export interface Totals {
  steps: number;
  toolCalls: number;
  inputTokens: number;
  cachedTokens: number;
  outputTokens: number;
  reasoningTokens: number;
}

export type LoopEvent =
  | { readonly kind: 'response'; readonly step: number; readonly model?: string | undefined; readonly usage?: Usage | undefined }
  | { readonly kind: 'toolCall'; readonly step: number; readonly name: string; readonly args: string; readonly result: unknown };

export interface TurnResult {
  readonly text: string;
  readonly stopped: 'done' | 'maxSteps';
  readonly totals: Totals;
}

export interface LoopOptions {
  readonly client: ModelClient;
  readonly tools: AgentTools;
  readonly definitions: readonly FunctionTool[];
  readonly instructions: string;
  /** Model calls allowed in one turn; default 30. */
  readonly maxSteps?: number;
  readonly onEvent?: (event: LoopEvent) => void | Promise<void>;
}

/** A conversation's history, held by the caller across turns. */
export class Conversation {
  readonly items: Item[] = [];
}

function outputText(items: readonly Item[]): string {
  return items.filter((item) => item.type === 'message')
    .flatMap((item) => (item.content as { type?: string; text?: string }[] | undefined) ?? [])
    .filter((part) => part.type === 'output_text').map((part) => part.text ?? '').join('');
}

function parseArguments(text: unknown): unknown {
  try {
    return JSON.parse(String(text));
  } catch {
    return undefined;
  }
}

export async function runTurn(conversation: Conversation, message: string, options: LoopOptions): Promise<TurnResult> {
  const maxSteps = options.maxSteps ?? 30;
  const totals: Totals = { steps: 0, toolCalls: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, reasoningTokens: 0 };
  options.tools.startTurn();
  conversation.items.push({ role: 'user', content: message });
  while (totals.steps < maxSteps) {
    const response = await options.client.create({
      instructions: options.instructions, tools: options.definitions, input: conversation.items,
    });
    totals.steps++;
    totals.inputTokens += response.usage?.input_tokens ?? 0;
    totals.cachedTokens += response.usage?.input_tokens_details?.cached_tokens ?? 0;
    totals.outputTokens += response.usage?.output_tokens ?? 0;
    totals.reasoningTokens += response.usage?.output_tokens_details?.reasoning_tokens ?? 0;
    await options.onEvent?.({ kind: 'response', step: totals.steps, model: response.model, usage: response.usage });
    conversation.items.push(...response.output);
    const calls = response.output.filter((item) => item.type === 'function_call');
    if (!calls.length) return { text: outputText(response.output), stopped: 'done', totals };
    for (const call of calls) {
      const args = parseArguments(call.arguments);
      const result = args === undefined
        ? { error: { code: 'invalid_argument', message: 'Tool arguments must be valid JSON.' } }
        : await options.tools.call(String(call.name), args);
      totals.toolCalls++;
      await options.onEvent?.({ kind: 'toolCall', step: totals.steps, name: String(call.name), args: String(call.arguments), result });
      conversation.items.push({ type: 'function_call_output', call_id: call.call_id, output: JSON.stringify(result) });
    }
  }
  return { text: '', stopped: 'maxSteps', totals };
}
