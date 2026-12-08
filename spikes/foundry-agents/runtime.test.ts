import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  cleanup, createState, loadState, parseState, saveState, setup, turn, verifyResponse,
  type Foundry, type State,
} from './runtime.ts';

function state(): State {
  return createState({
    FOUNDRY_PROJECT_ENDPOINT: 'https://example.services.ai.azure.com/api/projects/story/',
    FOUNDRY_PROJECT_RESOURCE_ID: '/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/spike/providers/Microsoft.CognitiveServices/accounts/example/projects/story',
    FOUNDRY_MODEL_NAME: 'my-deployment',
  });
}

function fixture(saved: State) {
  const calls: string[] = [];
  const foundry: Foundry = {
    async createAgent(name, instructions, id) {
      calls.push(`agent:${name}`);
      assert.equal(instructions.includes(saved.verificationCode), name === saved.specialistName);
      if (name === saved.parentName) assert.equal(id, 'connection-id');
      return { name, version: '1' };
    },
    async enableA2A(name) { calls.push(`enable:${name}`); },
    async createConnection() { calls.push('connection'); return 'connection-id'; },
    async principalId() { return 'parent-principal'; },
    async createConversation() { calls.push('conversation'); return 'conv-persisted'; },
    async respond(parent, conversation, input, delegate) {
      assert.equal(parent, saved.parentName);
      assert.equal(conversation, 'conv-persisted');
      assert(!input.includes(saved.verificationCode), 'The client must not leak the answer into a prompt.');
      calls.push(delegate ? 'delegate' : 'recall');
      return {
        status: 'completed',
        output_text: saved.verificationCode,
        output: delegate ? [{ type: 'remote_function_call', call_id: 'a2a-call' }] : [],
      };
    },
    async deleteConversation(id) { calls.push(`delete:${id}`); },
    async deleteAgent(name) { calls.push(`delete:${name}`); },
    async deleteConnection() { calls.push('delete:connection'); },
  };
  return { foundry, calls };
}

test('rejects missing configuration, mismatched projects, and corrupted state', () => {
  assert.throws(() => createState({}), /FOUNDRY_PROJECT_RESOURCE_ID/);
  const saved = state();
  assert.equal(saved.endpoint, 'https://example.services.ai.azure.com/api/projects/story');
  assert.throws(() => parseState({ ...saved, endpoint: 'https://other.example/api/projects/story' }), /matching/);
  assert.throws(() => parseState({ ...saved, conversationId: '' }), /Invalid spike state/);
  assert.throws(() => parseState({ ...saved, parentName: 'unrelated-agent' }), /Invalid spike state/);
  assert.throws(() => parseState({ ...saved, schemaVersion: 2 }), /Invalid spike state/);
});

test('setup enables the specialist before connecting it and never gives the code to the parent', async () => {
  const saved = state();
  const { foundry, calls } = fixture(saved);
  assert.equal(await setup(foundry, saved), 'parent-principal');
  assert.deepEqual(calls, [
    `agent:${saved.specialistName}`, `enable:${saved.specialistName}`,
    'connection', `agent:${saved.parentName}`,
  ]);
  saved.ready = true;
  await setup(foundry, saved);
  assert.equal(calls.length, 4, 'Completed setup should only retrieve the identity.');
});

test('saves before invoking and resumes using only persisted conversation state', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'foundry-spike-'));
  try {
    const path = join(directory, 'state.json');
    const saved = state();
    saved.ready = true;
    const { foundry } = fixture(saved);
    const respond = foundry.respond;
    foundry.respond = async (...args) => {
      assert.equal((await loadState(path)).conversationId, 'conv-persisted');
      return respond(...args);
    };
    const evidence: unknown[] = [];
    await turn(foundry, saved, 'start', undefined,
      () => saveState(path, saved), async (value) => { evidence.push(value); });
    const restored = await loadState(path);
    assert.equal(restored.delegationVerified, true);
    const next = fixture(restored);
    await turn(next.foundry, restored, 'resume', undefined,
      () => saveState(path, restored), async (value) => { evidence.push(value); });
    assert.equal((await loadState(path)).resumeVerified, true);
    assert.deepEqual(next.calls, ['recall'], 'Resume must not create another conversation.');
    assert.equal(evidence.length, 2);
    assert.match(await readFile(path, 'utf8'), /conv-persisted/);
  } finally {
    await rm(directory, { recursive: true });
  }
});

test('does not claim success for missing delegation evidence, wrong code, or failed responses', () => {
  const complete = { status: 'completed', output_text: 'expected-code', output: [] };
  assert.throws(() => verifyResponse(complete, 'expected-code', true), /No remote_function_call/);
  assert.throws(() => verifyResponse(complete, 'different-code', false), /exact specialist/);
  assert.throws(() => verifyResponse({ ...complete, status: 'incomplete', incomplete_details: { reason: 'max_output_tokens' } }, '', false), /max_output_tokens/);
  assert.throws(() => verifyResponse({ ...complete, status: 'failed', error: { message: 'rate limit' } }, '', false), /rate limit/);
  assert.throws(() => verifyResponse({ ...complete, output: [{ type: 'remote_function_call' }] }, 'expected-code', false), /recall-only/);
  assert.throws(() => verifyResponse({ ...complete, output: [{ type: 'remote_function_call', status: 'failed' }] }, 'expected-code', true), /remote tool call failed/);
  assert.throws(() => verifyResponse({ ...complete, output: [{ type: 'remote_function_call', error: { message: 'forbidden' } }] }, 'expected-code', true), /remote tool call failed/);
});

test('retains failed response evidence and permits retrying start with the saved conversation', async () => {
  const saved = state();
  saved.ready = true;
  const { foundry, calls } = fixture(saved);
  const respond = foundry.respond;
  foundry.respond = async () => ({ status: 'failed', error: { message: 'A2A forbidden' } });
  let evidenceSaved = false;
  await assert.rejects(turn(foundry, saved, 'start', undefined, async () => {},
    async () => { evidenceSaved = true; }), /A2A forbidden/);
  assert.equal(evidenceSaved, true);
  assert.equal(saved.delegationVerified, false);
  assert.equal(saved.conversationId, 'conv-persisted');
  foundry.respond = respond;
  await turn(foundry, saved, 'start', undefined, async () => {}, async () => {});
  assert.equal(calls.filter((call) => call === 'conversation').length, 1);
  assert.equal(saved.delegationVerified, true);
});

test('rejects invalid turn sequences without invoking Foundry', async () => {
  const saved = state();
  const { foundry, calls } = fixture(saved);
  const run = (command: 'start' | 'resume' | 'chat', prompt?: string) =>
    turn(foundry, saved, command, prompt, async () => {}, async () => {});
  await assert.rejects(run('start'), /Finish setup/);
  saved.ready = true;
  await assert.rejects(run('resume'), /Run start first/);
  saved.conversationId = 'conv-persisted';
  await assert.rejects(run('resume'), /Delegation was not verified/);
  await assert.rejects(run('chat', '  '), /non-empty/);
  saved.delegationVerified = true;
  await assert.rejects(run('start'), /already exists/);
  assert.deepEqual(calls, []);
});

test('a later failed recall check clears an earlier successful verification', async () => {
  const saved = state();
  saved.ready = true;
  saved.conversationId = 'conv-persisted';
  saved.delegationVerified = true;
  saved.resumeVerified = true;
  const { foundry } = fixture(saved);
  foundry.respond = async () => ({ status: 'failed', error: { message: 'timeout' } });
  let persistedFlag = true;
  await assert.rejects(turn(foundry, saved, 'resume', undefined,
    async () => { persistedFlag = saved.resumeVerified; }, async () => {}), /timeout/);
  assert.equal(persistedFlag, false);
  assert.equal(saved.resumeVerified, false);
});

test('cleanup targets only recorded resources and stops on a deletion failure', async () => {
  const saved = state();
  saved.conversationId = 'conv-persisted';
  const { foundry, calls } = fixture(saved);
  await cleanup(foundry, saved);
  assert.deepEqual(calls, [
    'delete:conv-persisted', `delete:${saved.parentName}`,
    'delete:connection', `delete:${saved.specialistName}`,
  ]);
  calls.length = 0;
  foundry.deleteAgent = async () => { throw new Error('permission denied'); };
  await assert.rejects(cleanup(foundry, saved), /permission denied/);
  assert.deepEqual(calls, ['delete:conv-persisted']);
});
