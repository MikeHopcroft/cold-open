import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { memfs } from 'memfs';
import { AgentTools } from '../agent/adapter.ts';
import { Conversation, runTurn } from '../agent/loop.ts';
import type { Item, ModelClient } from '../agent/loop.ts';
import { toolDefinitions } from '../agent/tools.ts';
import { openRepository } from '../core/git-storage.ts';
import type { ProjectSession } from '../core/session.ts';
import { agentRequest, authorTurn, checkAgentTurn, i1Text, note } from './scenario.ts';
import { cleanupWorkspace, createFixtureRepository } from '../tests/support/workspace.ts';
import type { WorkspaceFilesystem } from '../tests/support/workspace.ts';

const call = (name: string, args: unknown): Item =>
  ({ type: 'function_call', call_id: `call-${randomUUID()}`, name, arguments: JSON.stringify(args) });
const message = (text: string): Item => ({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });

/** A model that plays back one output per step. */
function scripted(steps: readonly Item[][]): ModelClient {
  let step = 0;
  return { async create() { return { model: 'scripted', output: steps[step++]! }; } };
}

async function scenarioWorkspace(t: { diagnostic(message: string): void }) {
  const filesystem = memfs().fs as unknown as WorkspaceFilesystem;
  const temporaryRoot = join(tmpdir(), `cold-open-scenario-${randomUUID()}`);
  await filesystem.promises.mkdir(temporaryRoot, { recursive: true });
  const { workspace } = await createFixtureRepository({ fs: filesystem, temporaryRoot });
  t.diagnostic(`memory workspace: ${workspace.directory}`);
  const open = () => openRepository(filesystem, workspace.repositoryDirectory, { journal: { unlinkBeforeReplace: true } });
  return { open, cleanup: () => cleanupWorkspace(workspace) };
}

/** Runs the agent turn with a scripted model in a fresh session; returns the session and the tools called. */
async function agentTurn(open: () => Promise<ProjectSession>, steps: readonly Item[][]) {
  const session = await open();
  const called: string[] = [];
  const result = await runTurn(new Conversation(), agentRequest, {
    client: scripted(steps), tools: new AgentTools(session), definitions: toolDefinitions, instructions: '',
    onEvent: (event) => { if (event.kind === 'toolCall') called.push(event.name); },
  });
  assert.equal(result.stopped, 'done');
  return { session, called };
}

test('scenario: an author turn, then an agent turn that reviews it, acts on the note, and commits', async (t) => {
  const { open, cleanup } = await scenarioWorkspace(t);
  try {
    const author = await authorTurn(await open());
    // The agent gets its own session, as it would in another process.
    const { session, called } = await agentTurn(open, [
      [call('history', { limit: 2 })],
      [call('changes', { from: author.initialCommit, to: 'HEAD' })],
      [call('read', { address: note })],
      [call('edit', { operations: [
        { op: 'replaceText', field: i1Text, find: 'proper to listen', replace: 'proper to overhear' },
        { op: 'setField', field: `${note}/resolved`, value: true },
      ] })],
      [call('commit', { summary: 'Use "overhear" in Lane\'s reply, as noted' })],
      [message('Done.')],
    ]);
    await checkAgentTurn(session, author, called);
    await checkAgentTurn(await open(), author, called);
  } finally {
    await cleanup();
  }
});

test('the agent check fails an agent that edits the line but leaves the note open', async (t) => {
  const { open, cleanup } = await scenarioWorkspace(t);
  try {
    const author = await authorTurn(await open());
    const { session, called } = await agentTurn(open, [
      [call('changes', { from: author.initialCommit, to: 'HEAD' })],
      [call('edit', { operations: [{ op: 'replaceText', field: i1Text, find: 'proper to listen', replace: 'proper to overhear' }] })],
      [call('commit', { summary: 'Overhear' })],
      [message('Done.')],
    ]);
    await assert.rejects(checkAgentTurn(session, author, called), /the note is resolved/);
  } finally {
    await cleanup();
  }
});
