import { AIProjectClient } from '@azure/ai-projects';
import { AzureCliCredential } from '@azure/identity';
import { mkdir, open, readFile, unlink, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  cleanup, createState, isRecord, loadState, saveState, setup, turn,
  type Foundry, type State,
} from './runtime.ts';

const directory = new URL('.local/', import.meta.url);
const statePath = fileURLToPath(new URL('state.json', directory));
const consumerRole = 'eed3b665-ab3a-47b6-8f48-c9382fb1dad6';

function adapter(state: State): Foundry {
  const credential = new AzureCliCredential();
  const project = new AIProjectClient(state.endpoint, credential, { retryOptions: { maxRetries: 0 } });
  const openai = project.getOpenAIClient({ maxRetries: 0, timeout: 180_000 });
  const connectionId = `${state.projectResourceId}/connections/${state.connectionName}`;

  async function arm(method: 'PUT' | 'DELETE', body?: object): Promise<void> {
    const token = await credential.getToken('https://management.azure.com/.default');
    const response = await fetch(
      `https://management.azure.com${connectionId}?api-version=2025-04-01-preview`,
      {
        method,
        headers: { Authorization: `Bearer ${token.token}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(60_000),
      },
    );
    if (method === 'DELETE' && response.status === 404) {
      console.log(`Connection already absent: ${state.connectionName}`);
      return;
    }
    if (!response.ok) {
      throw new Error(`Connection ${method} failed (${response.status}): ${await response.text()}`);
    }
    if (response.status === 202) {
      throw new Error('Connection operation is still pending. Wait for ARM completion before retrying this command.');
    }
  }

  async function deleteIfPresent(action: () => Promise<unknown>, label: string): Promise<void> {
    try {
      await action();
    } catch (error) {
      if (!isRecord(error) || (error.status !== 404 && error.statusCode !== 404)) throw error;
      console.log(`Already absent: ${label}`);
    }
  }

  return {
    async createAgent(name, instructions, id) {
      // Reuse a version after interrupted setup instead of creating duplicates.
      try {
        const existing = await project.agents.get(name);
        return { name: existing.name, version: existing.versions.latest.version };
      } catch (error) {
        if (!isRecord(error) || error.statusCode !== 404) throw error;
      }
      const agent = await project.agents.createVersion(name, {
        kind: 'prompt',
        model: state.model,
        instructions,
        ...(id ? {
          tools: [{ type: 'a2a', a2a_version: '1.0', project_connection_id: id }],
        } : {}),
      });
      return { name: agent.name, version: agent.version };
    },
    async enableA2A(name, version) {
      await project.agents.patchAgentObject(name, {
        agentEndpoint: {
          version_selector: {
            version_selection_rules: [{
              type: 'FixedRatio', agent_version: version, traffic_percentage: 100,
            }],
          },
          protocol_configuration: { responses: {}, a2a: {} },
        },
        agentCard: {
          version: '1.0',
          description: 'A cold-open story specialist for the A2A spike.',
          skills: [{
            id: 'story-development', name: 'Story development',
            description: 'Suggest premises, apply supplied constraints, and report a verification code.',
          }],
        },
      });
    },
    async createConnection() {
      await arm('PUT', {
        properties: {
          authType: 'AgenticIdentityToken',
          category: 'RemoteA2A',
          group: 'ServicesAndApps',
          target: `${state.endpoint}/agents/${state.specialistName}/endpoint/protocols/a2a`,
          audience: 'https://ai.azure.com',
          isSharedToAll: true,
          credentials: {},
          metadata: { ApiType: 'Azure' },
        },
      });
      return connectionId;
    },
    async principalId(name) {
      const agent = await project.agents.get(name);
      const principal = agent.instance_identity?.principal_id;
      if (!principal) throw new Error('Parent agent has no instance identity yet. Wait and retry setup.');
      return principal;
    },
    async createConversation() {
      return (await openai.conversations.create()).id;
    },
    async respond(parent, conversation, input, delegate) {
      return openai.responses.create(
        { conversation, input, tool_choice: delegate ? 'required' : 'none' },
        { body: { agent_reference: { name: parent, type: 'agent_reference' } } },
      );
    },
    async deleteConversation(id) {
      await deleteIfPresent(() => openai.conversations.delete(id), `conversation ${id}`);
    },
    async deleteAgent(name) {
      await deleteIfPresent(() => project.agents.delete(name), `agent ${name}`);
    },
    async deleteConnection() {
      await arm('DELETE');
    },
  };
}

async function main(): Promise<void> {
  const [command, ...args] = process.argv.slice(2);
  if (!command || command === '--help') {
    console.log(`Foundry A2A spike (run az login first)

npm start -- setup          Create two agents and an A2A connection; print RBAC commands
npm start -- start          Verify A2A delegation in a new conversation
npm start -- resume         Verify recall in a later process without tools
npm start -- chat "prompt"  Explore A2A using the saved conversation
npm start -- status         Print saved local state (no Azure requests)
npm start -- cleanup        Delete this spike's conversation, agents, and connection

Setup requires FOUNDRY_PROJECT_ENDPOINT, FOUNDRY_PROJECT_RESOURCE_ID,
and FOUNDRY_MODEL_NAME. See README.md for permissions and limitations.`);
    return;
  }
  if (!['setup', 'start', 'resume', 'chat', 'status', 'cleanup'].includes(command) ||
      (command !== 'chat' && args.length !== 0) ||
      (command === 'chat' && !args.join(' ').trim())) {
    throw new Error('Invalid command or arguments. Run npm start -- --help.');
  }
  await mkdir(directory, { recursive: true });
  const lockPath = new URL('command.lock', directory);
  const lock = await open(lockPath, 'wx').catch((error: unknown) => {
    if (isRecord(error) && error.code === 'EEXIST') {
      throw new Error('Another spike command holds .local\\command.lock. If a previous process crashed, confirm it has stopped before removing only that lock file.');
    }
    throw error;
  });
  try {
    let state: State;
    if (command === 'setup') {
      try {
        await readFile(statePath);
      } catch (error) {
        if (!isRecord(error) || error.code !== 'ENOENT') throw error;
        await saveState(statePath, createState(process.env));
      }
    }
    state = await loadState(statePath);
    if (command === 'status') {
      console.log(JSON.stringify(state, null, 2));
      return;
    }
    const foundry = adapter(state);
    if (command === 'setup') {
      const principal = await setup(foundry, state);
      const scope = `${state.projectResourceId}/agents/${state.specialistName}`;
      console.log('Have an RBAC administrator grant the parent identity access to the specialist:');
      console.log(`az role assignment create --assignee-object-id "${principal}" --assignee-principal-type ServicePrincipal --role "${consumerRole}" --scope "${scope}"`);
      console.log('Before cleanup, remove that role assignment with:');
      console.log(`az role assignment delete --assignee "${principal}" --role "${consumerRole}" --scope "${scope}"`);
      state.ready = true;
      await saveState(statePath, state);
      console.log('Setup saved. After granting access and allowing RBAC propagation, run start.');
    } else if (command === 'cleanup') {
      await cleanup(foundry, state);
      await unlink(statePath);
      console.log('Deleted spike resources and local state. Response evidence remains in .local.');
    } else if (command === 'start' || command === 'resume' || command === 'chat') {
      console.log(await turn(
        foundry, state, command, args.join(' '),
        () => saveState(statePath, state),
        async (response) => {
          const path = new URL(`${command}-${Date.now()}.json`, directory);
          await writeFile(path, `${JSON.stringify(response, null, 2)}\n`, { mode: 0o600 });
          console.log(`Response evidence: ${fileURLToPath(path)}`);
        },
      ));
      if (command !== 'chat') console.log(`${command} verification passed.`);
    }
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  console.error('For authentication failures run az login. For 403 check project roles and the parent A2A role assignment. State is retained for inspection or cleanup.');
  process.exitCode = 1;
});
