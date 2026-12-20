import type { ProjectSession } from '../core/session.ts';
import { toolDefinitions } from './tools.ts';

/**
 * Connects the model's tool calls to one ProjectSession for a whole
 * conversation, as api.md specifies for agent tools: revisions are hidden.
 * The adapter remembers the revision of the latest successful result and
 * supplies it to edit; it forgets it at the start of each user turn, so the
 * agent must read before its first edit in a turn, and again after a commit.
 * Revisions are removed from
 * every result, so the model never sees or copies them.
 */

type Result = Record<string, unknown>;

const toolNames = new Set(toolDefinitions.map((tool) => tool.name));

function error(code: string, message: string): Result {
  return { error: { code, message } };
}

/** The result without revision tokens: the top-level revision and a stale_revision error's current. */
function withoutRevisions(result: Result): Result {
  const { revision: _, ...rest } = result;
  if (rest.error && typeof rest.error === 'object') {
    const { current: __, ...details } = rest.error as Result;
    rest.error = details;
  }
  return rest;
}

export class AgentTools {
  readonly #session: ProjectSession;
  #revision: string | undefined;

  constructor(session: ProjectSession) {
    this.#session = session;
  }

  /** Called at the start of each user turn: the next edit needs a fresh read. */
  startTurn(): void {
    this.#revision = undefined;
  }

  /** Runs one tool call; failures are returned as results, never thrown. */
  async call(name: string, args: unknown): Promise<Result> {
    if (!toolNames.has(name)) return error('unsupported', `Unknown tool ${name}.`);
    if (args === null || typeof args !== 'object' || Array.isArray(args)) {
      return error('invalid_argument', 'Arguments must be a JSON object.');
    }
    if ('revision' in args) return error('invalid_argument', 'Revisions are managed for you; leave revision out.');
    let input = args as Result;
    if (name === 'edit') {
      if (this.#revision === undefined) {
        return error('stale_revision', 'Read the project before your first edit in this turn, then edit.');
      }
      input = { ...input, revision: this.#revision };
    }
    const result = await this.#session.invoke(name, input) as Result;
    // Only a successful result moves the revision: after an error the agent must read again.
    // A commit moves HEAD, so the agent must also read again before editing.
    if (name === 'commit' && !result.error) this.#revision = undefined;
    else if (!result.error && typeof result.revision === 'string') this.#revision = result.revision;
    return withoutRevisions(result);
  }
}
