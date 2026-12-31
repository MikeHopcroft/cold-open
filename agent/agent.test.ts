import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { TestContext } from 'node:test';
import { memfs } from 'memfs';
import { openRepository } from '../core/git-storage.ts';
import { ProjectSession, toolArguments } from '../core/session.ts';
import { cleanupWorkspace, createFixtureRepository } from '../tests/support/workspace.ts';
import type { WorkspaceFilesystem } from '../tests/support/workspace.ts';
import { AgentTools } from './adapter.ts';
import { filteredRequest, filteredResponse } from './node/foundry.ts';
import { section } from './instructions.ts';
import { briefPath, loadInstructions } from './node/brief.ts';
import { Conversation, runTurn } from './loop.ts';
import type { Item, ModelClient, ModelRequest, ModelResponse } from './loop.ts';
import { toolDefinitions } from './tools.ts';

const scene = 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage';
const fixture = fileURLToPath(new URL('../fixtures/earnest', import.meta.url));

async function writableTools(t: TestContext) {
  const filesystem = memfs().fs as unknown as WorkspaceFilesystem;
  const temporaryRoot = join(tmpdir(), `cold-open-agent-${randomUUID()}`);
  await filesystem.promises.mkdir(temporaryRoot, { recursive: true });
  const { workspace } = await createFixtureRepository({ fs: filesystem, temporaryRoot });
  t.diagnostic(`memory workspace: ${workspace.directory}`);
  const session = await openRepository(filesystem, workspace.repositoryDirectory, { journal: { unlinkBeforeReplace: true } });
  return { tools: new AgentTools(session), cleanup: () => cleanupWorkspace(workspace) };
}

/** A fake model that returns scripted outputs in turn and records each request. */
function scripted(outputs: readonly Item[][]): ModelClient & { readonly requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  return {
    requests,
    async create(request): Promise<ModelResponse> {
      requests.push({ ...request, input: structuredClone([...request.input]) });
      const output = outputs[Math.min(requests.length - 1, outputs.length - 1)]!;
      return { model: 'fake', output, usage: { input_tokens: 100, output_tokens: 10, input_tokens_details: { cached_tokens: 40 },
        output_tokens_details: { reasoning_tokens: 3 } } };
    },
  };
}

const call = (name: string, args: unknown, id = 'call-1'): Item =>
  ({ type: 'function_call', call_id: id, name, arguments: typeof args === 'string' ? args : JSON.stringify(args) });
const message = (text: string): Item => ({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });

test('tool definitions match api.ts arguments (less revision) and the brief\'s Tools section', () => {
  const brief = section(fs.readFileSync(briefPath, 'utf8'), 'Tools');
  for (const tool of toolDefinitions) {
    const expected = (toolArguments[tool.name] ?? []).filter((name) => name !== 'revision');
    assert.deepEqual(Object.keys(tool.parameters.properties).sort(), [...expected].sort(), tool.name);
    const heading = brief.indexOf(`### ${tool.name}`);
    assert.notEqual(heading, -1, `the brief documents ${tool.name}`);
    const next = brief.indexOf('\n### ', heading + 1);
    const documentation = brief.slice(heading, next === -1 ? undefined : next);
    for (const name of expected) assert(documentation.includes(`\`${name}\``), `the brief documents ${tool.name} ${name}`);
  }
});

test('instructions are the brief\'s Brief section only', () => {
  const instructions = loadInstructions();
  assert.match(instructions, /^You help a writer/);
  assert.doesNotMatch(instructions, /### outline|## Tools/);
});

test('the adapter supplies revisions to edit, hides them, and requires a read in each turn', async (t) => {
  const { tools, cleanup } = await writableTools(t);
  const rename = { operations: [{ op: 'retitle', node: scene, title: 'I.1' }] };
  assert.equal(((await tools.call('edit', rename)).error as any).code, 'stale_revision', 'no read yet');
  const read = await tools.call('read', { address: scene });
  assert.equal(read.revision, undefined, 'revisions are hidden');
  const edited = await tools.call('edit', rename);
  assert.equal(edited.error, undefined, JSON.stringify(edited.error));
  assert.equal(edited.revision, undefined);
  const again = await tools.call('edit', { operations: [{ op: 'retitle', node: scene, title: 'I.1 again' }] });
  assert.equal(again.error, undefined, 'an edit result counts as a read');

  tools.startTurn();
  assert.equal(((await tools.call('edit', rename)).error as any).code, 'stale_revision', 'a new turn needs a fresh read');
  const failed = await tools.call('read', { address: 'script/nowhere' });
  assert.equal((failed.error as any).code, 'not_found');
  assert.equal(failed.revision, undefined);
  assert.equal(((await tools.call('edit', rename)).error as any).code, 'stale_revision', 'a failed read does not count');
  assert.equal(((await tools.call('outline', { address: '', revision: 'x' })).error as any).code, 'invalid_argument');
  assert.equal(((await tools.call('explode', {})).error as any).code, 'unsupported');

  await tools.call('read', { address: scene });
  const status = await tools.call('status', {});
  assert.equal(status.uncommitted, 1, JSON.stringify(status));
  const changes: any = await tools.call('changes', { from: 'HEAD' });
  assert.deepEqual(changes.changes.map((change: any) => change.kind), ['fieldChanged']);
  const committed = await tools.call('commit', { summary: 'Retitle I.1' });
  assert.equal(typeof committed.commit, 'string');
  assert.equal(committed.revision, undefined);
  assert.equal(((await tools.call('edit', rename)).error as any).code, 'stale_revision', 'a commit needs a fresh read');
  const history: any = await tools.call('history', { limit: 1 });
  assert.equal(history.commits[0].summary, 'Retitle I.1');
  assert.equal((await tools.call('edit', rename)).error, undefined, 'history counts as a read');
  await cleanup();
});

test('the loop runs function calls through the adapter and resends the whole history', async () => {
  const session = await ProjectSession.open(fs.promises, fixture);
  const client = scripted([
    [{ type: 'reasoning', encrypted_content: 'opaque' }, call('outline', { address: 'script/acts' })],
    [message('Three acts.')],
  ]);
  const events: string[] = [];
  const conversation = new Conversation();
  const result = await runTurn(conversation, 'How many acts?', {
    client, tools: new AgentTools(session), definitions: toolDefinitions, instructions: 'Be brief.',
    onEvent: (event) => { events.push(event.kind === 'response' ? `response ${event.step}` : `${event.name} ${event.args}`); },
  });
  assert.equal(result.text, 'Three acts.');
  assert.deepEqual(result.totals, { steps: 2, toolCalls: 1, inputTokens: 200, cachedTokens: 80, outputTokens: 20, reasoningTokens: 6 });
  assert.deepEqual(events, ['response 1', 'outline {"address":"script/acts"}', 'response 2']);
  assert.equal(client.requests[0]!.instructions, 'Be brief.');
  assert.equal(client.requests[0]!.tools, toolDefinitions);
  const second = client.requests[1]!.input;
  assert.deepEqual(second.map((item) => item.type ?? item.role), ['user', 'reasoning', 'function_call', 'function_call_output']);
  const output = JSON.parse(String(second[3]!.output));
  assert.equal(second[3]!.call_id, 'call-1');
  assert.equal(output.node.count, 3);
  assert.equal(output.revision, undefined);

  const next = await runTurn(conversation, 'Thanks.', {
    client: scripted([[message('You are welcome.')]]), tools: new AgentTools(session), definitions: toolDefinitions, instructions: '',
  });
  assert.equal(next.text, 'You are welcome.');
  assert.equal(conversation.items.length, 7, 'the conversation keeps every turn');
});

test('content-filter blocks are recognized on either side; other errors are not', () => {
  const input = filteredRequest({ status: 400, error: { code: 'content_filter', message: 'The response was filtered due to the prompt. More text.' } });
  assert.equal(input?.side, 'input');
  assert.equal(input?.message, 'The content filter blocked the input: The response was filtered due to the prompt.');
  assert.equal(filteredRequest({ status: 400, error: { code: 'invalid_request' } }), undefined);
  assert.equal(filteredRequest({ status: 429 }), undefined);
  assert.equal(filteredResponse({ status: 'incomplete', incomplete_details: { reason: 'content_filter' } })?.side, 'output');
  assert.equal(filteredResponse({ status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }), undefined);
  assert.equal(filteredResponse({ status: 'completed' }), undefined);
});

test('the loop returns malformed arguments to the model as errors and stops at the step limit', async () => {
  const session = await ProjectSession.open(fs.promises, fixture);
  const client = scripted([[call('search', '{not json')]]);
  const result = await runTurn(new Conversation(), 'Loop forever.', {
    client, tools: new AgentTools(session), definitions: toolDefinitions, instructions: '', maxSteps: 3,
  });
  assert.equal(result.stopped, 'maxSteps');
  assert.equal(result.totals.steps, 3);
  const output = client.requests[1]!.input.find((item) => item.type === 'function_call_output')!;
  assert.equal(JSON.parse(String(output.output)).error.code, 'invalid_argument');
});
