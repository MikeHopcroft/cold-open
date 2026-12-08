import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface State {
  schemaVersion: 1;
  endpoint: string;
  projectResourceId: string;
  model: string;
  parentName: string;
  specialistName: string;
  connectionName: string;
  verificationCode: string;
  ready: boolean;
  conversationId?: string;
  delegationVerified: boolean;
  resumeVerified: boolean;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function validateProject(endpoint: string, resourceId: string): string {
  const url = new URL(endpoint);
  const match = /^\/subscriptions\/[0-9a-f-]+\/resourceGroups\/[^/]+\/providers\/Microsoft\.CognitiveServices\/accounts\/([^/]+)\/projects\/([^/]+)$/i.exec(resourceId);
  if (
    !match || url.protocol !== 'https:' || url.username || url.password ||
    url.port || url.search || url.hash ||
    url.hostname !== `${match[1]}.services.ai.azure.com`.toLowerCase() ||
    url.pathname.replace(/\/$/, '') !== `/api/projects/${match[2]}`
  ) {
    throw new Error('Use matching public-Azure FOUNDRY_PROJECT_ENDPOINT and FOUNDRY_PROJECT_RESOURCE_ID values.');
  }
  return url.href.replace(/\/$/, '');
}

export function createState(env: NodeJS.ProcessEnv): State {
  function required(name: string): string {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Set ${name} before running setup. See README.md.`);
    return value;
  }
  const projectResourceId = required('FOUNDRY_PROJECT_RESOURCE_ID');
  const endpoint = validateProject(required('FOUNDRY_PROJECT_ENDPOINT'), projectResourceId);
  const suffix = randomUUID().slice(0, 8);
  return {
    schemaVersion: 1,
    endpoint,
    projectResourceId,
    model: required('FOUNDRY_MODEL_NAME'),
    parentName: `cold-open-parent-${suffix}`,
    specialistName: `cold-open-specialist-${suffix}`,
    connectionName: `cold-open-a2a-${suffix}`,
    verificationCode: randomUUID(),
    ready: false,
    delegationVerified: false,
    resumeVerified: false,
  };
}

export function parseState(value: unknown): State {
  if (
    !isRecord(value) || value.schemaVersion !== 1 ||
    typeof value.endpoint !== 'string' || typeof value.projectResourceId !== 'string' ||
    typeof value.model !== 'string' || !value.model.trim() ||
    typeof value.parentName !== 'string' || !/^cold-open-parent-[0-9a-f]{8}$/.test(value.parentName) ||
    typeof value.specialistName !== 'string' || !/^cold-open-specialist-[0-9a-f]{8}$/.test(value.specialistName) ||
    typeof value.connectionName !== 'string' || !/^cold-open-a2a-[0-9a-f]{8}$/.test(value.connectionName) ||
    typeof value.verificationCode !== 'string' || !/^[0-9a-f-]{36}$/.test(value.verificationCode) ||
    typeof value.ready !== 'boolean' || typeof value.delegationVerified !== 'boolean' ||
    typeof value.resumeVerified !== 'boolean' ||
    (value.conversationId !== undefined &&
      (typeof value.conversationId !== 'string' || !value.conversationId.trim()))
  ) {
    throw new Error('Invalid spike state. Restore the original state file; do not silently create replacement resources.');
  }
  validateProject(value.endpoint, value.projectResourceId);
  return {
    schemaVersion: 1,
    endpoint: value.endpoint,
    projectResourceId: value.projectResourceId,
    model: value.model,
    parentName: value.parentName,
    specialistName: value.specialistName,
    connectionName: value.connectionName,
    verificationCode: value.verificationCode,
    ready: value.ready,
    delegationVerified: value.delegationVerified,
    resumeVerified: value.resumeVerified,
    ...(typeof value.conversationId === 'string' ? { conversationId: value.conversationId } : {}),
  };
}

export async function loadState(path: string): Promise<State> {
  return parseState(JSON.parse(await readFile(path, 'utf8')));
}

export async function saveState(path: string, state: State): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  await writeFile(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
  await rename(temporary, path);
}

export interface AgentRef {
  name: string;
  version: string;
}

export interface Foundry {
  createAgent(name: string, instructions: string, connectionId?: string): Promise<AgentRef>;
  enableA2A(name: string, version: string): Promise<void>;
  createConnection(state: State): Promise<string>;
  principalId(name: string): Promise<string>;
  createConversation(): Promise<string>;
  respond(parent: string, conversation: string, input: string, delegate: boolean): Promise<unknown>;
  deleteConversation(id: string): Promise<void>;
  deleteAgent(name: string): Promise<void>;
  deleteConnection(state: State): Promise<void>;
}

export async function setup(foundry: Foundry, state: State): Promise<string> {
  if (state.ready) return foundry.principalId(state.parentName);
  const specialist = await foundry.createAgent(
    state.specialistName,
    'You are a story-development specialist. Give a concise cold-open premise when asked. ' +
      `Your verification code is ${state.verificationCode}. Return it exactly when asked. ` +
      'You receive only the A2A request, not guaranteed access to the parent conversation. ' +
      'Report missing context honestly. Do not invent prior conversations.',
  );
  await foundry.enableA2A(specialist.name, specialist.version);
  const connectionId = await foundry.createConnection(state);
  await foundry.createAgent(
    state.parentName,
    'You coordinate story development. Delegate specialist requests through your A2A tool. ' +
      'Pass the relevant user constraints explicitly; do not assume shared memory. ' +
      'Preserve the specialist verification code exactly in your answer when requested. ' +
      'For recall-only requests, answer from this conversation without contacting the specialist.',
    connectionId,
  );
  return foundry.principalId(state.parentName);
}

export function responseText(response: unknown): string {
  if (!isRecord(response) || response.status !== 'completed') {
    const details = isRecord(response)
      ? JSON.stringify(response.error ?? response.incomplete_details ?? response.status)
      : 'invalid response';
    throw new Error(`Foundry response did not complete: ${details}`);
  }
  if (typeof response.output_text !== 'string' || !response.output_text.trim()) {
    throw new Error('Foundry returned no text. Inspect the saved response and Foundry trace.');
  }
  return response.output_text;
}

export function verifyResponse(response: unknown, code: string, delegated: boolean): string {
  const text = responseText(response);
  if (!isRecord(response) || !Array.isArray(response.output)) {
    throw new Error('Foundry response is missing output evidence.');
  }
  const calls = response.output.filter(
    (item: unknown) => isRecord(item) && item.type === 'remote_function_call',
  );
  if (delegated && calls.length === 0) {
    throw new Error('No remote_function_call evidence. Delegation is NOT verified; inspect the Foundry trace.');
  }
  if (!delegated && calls.length !== 0) {
    throw new Error('The recall-only response called a remote tool; saved-context reuse is NOT verified.');
  }
  if (calls.some((item: unknown) => isRecord(item) &&
      ((item.status !== undefined && item.status !== 'completed') || item.error != null))) {
    throw new Error('A remote tool call failed or did not complete. Delegation is NOT verified.');
  }
  if (!text.includes(code)) {
    throw new Error('The exact specialist verification code was not returned. This check is NOT verified.');
  }
  return text;
}

export async function turn(
  foundry: Foundry,
  state: State,
  command: 'start' | 'resume' | 'chat',
  prompt: string | undefined,
  persist: () => Promise<void>,
  evidence: (response: unknown) => Promise<void>,
): Promise<string> {
  if (!state.ready) throw new Error('Finish setup and grant the printed A2A role before starting.');
  if (command === 'start' && state.delegationVerified) {
    throw new Error('A conversation already exists. Use resume or chat; cleanup before a fresh experiment.');
  }
  if (command !== 'start' && !state.conversationId) {
    throw new Error('Run start first to create and verify a conversation.');
  }
  if (command === 'resume' && !state.delegationVerified) {
    throw new Error('Delegation was not verified. Inspect evidence before attempting the recall check.');
  }
  if (command === 'chat' && !prompt?.trim()) throw new Error('Provide a non-empty chat prompt.');
  if (!state.conversationId) {
    state.conversationId = await foundry.createConversation();
    await persist();
  }
  if (command === 'resume') {
    state.resumeVerified = false;
    await persist();
  }
  let input: string;
  if (command === 'start') {
    input = 'Ask the specialist for a concise mystery cold-open premise and its exact verification code. ' +
      'Include the complete code verbatim in your answer so we can recall it later.';
  } else if (command === 'resume') {
    input = 'Without calling any tools, recall the exact specialist verification code from our earlier conversation. ' +
      'Return the complete code verbatim. If it is unavailable, say so.';
  } else {
    if (!prompt?.trim()) throw new Error('Provide a non-empty chat prompt.');
    input = prompt;
  }
  const response = await foundry.respond(
    state.parentName, state.conversationId, input, command !== 'resume',
  );
  await evidence(response);
  const text = command === 'chat'
    ? responseText(response)
    : verifyResponse(response, state.verificationCode, command === 'start');
  if (command === 'start') state.delegationVerified = true;
  if (command === 'resume') state.resumeVerified = true;
  await persist();
  return text;
}

export async function cleanup(foundry: Foundry, state: State): Promise<void> {
  if (state.conversationId) await foundry.deleteConversation(state.conversationId);
  await foundry.deleteAgent(state.parentName);
  await foundry.deleteConnection(state);
  await foundry.deleteAgent(state.specialistName);
}
