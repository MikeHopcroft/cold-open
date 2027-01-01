import { Conversation, runTurn } from '../../agent/loop.ts';
import type { LoopEvent, ModelClient, Totals } from '../../agent/loop.ts';
import { compareProjects } from '../../core/changes.ts';
import { merge } from '../../core/merge.ts';
import type { Conflict, Merged, Snapshot } from '../../core/merge.ts';
import { defaultSchema } from '../../core/project.ts';
import type { DraftServer } from './server.ts';
import type { DraftStore, Landing } from './store.ts';
import { indexTree } from './tree.ts';
import { textFields, toProject, Workspace, workspaceTools } from './workspace.ts';

/**
 * One request to an agent. It works in its own workspace, checks its work against
 * what authors did meanwhile, and lands it, unless someone stops it first.
 */

export interface RunOptions {
  readonly store: DraftStore;
  readonly server: Pick<DraftServer, 'land'>;
  readonly client: ModelClient;
  readonly instructions: string;
  readonly draft: string;
  readonly id: string;
  readonly author: string;
  readonly request: string;
  /** What the writer is looking at, so that they can say "this scene". */
  readonly context?: string;
  /** Model calls allowed in the work, and again in each check. */
  readonly maxSteps?: number;
  /** How often it checks its work against what authors did meanwhile, if they keep editing. */
  readonly maxChecks?: number;
  /** For the experiment: what would have landed without the check that follows. */
  readonly onMerged?: (merged: Snapshot) => void;
  readonly onEvent?: (event: LoopEvent, part: 'work' | 'check') => void | Promise<void>;
}

export interface RunResult {
  readonly status: 'landed' | 'answered' | 'stopped';
  readonly answer: string;
  readonly landing?: Landing;
  /** What merges could not settle, before the agent looked at it. */
  readonly conflicts: readonly Conflict[];
  readonly totals: { readonly work: Totals; readonly checks: readonly Totals[] };
}

class Stopped extends Error {}

export async function runAgent(options: RunOptions): Promise<RunResult> {
  const { store, server, draft, id, author } = options;
  const request = options.context ? `${options.request}\n\n(${options.context})` : options.request;
  const base = await store.startRun(draft, { id, author, request });
  const check = async () => {
    if (await store.runStatus(id) !== 'running') throw new Stopped();
  };
  /**
   * The model cannot be interrupted while it is thinking, but it is not asked again.
   * What it still does until then stays in its workspace, which nobody else sees.
   */
  const client: ModelClient = {
    async create(modelRequest) {
      await check();
      return options.client.create(modelRequest);
    },
  };
  const work = async (start: Snapshot, message: string, part: 'work' | 'check') => {
    const workspace = new Workspace(start);
    const { onEvent, maxSteps } = options;
    const turn = await runTurn(new Conversation(), message, {
      client, tools: workspace.tools, definitions: workspaceTools, instructions: options.instructions,
      ...(maxSteps ? { maxSteps } : {}), ...(onEvent ? { onEvent: (event) => onEvent(event, part) } : {}),
    });
    if (turn.stopped !== 'done') throw new Error('The agent did not finish within its steps.');
    return { ...turn, snapshot: workspace.result(author) };
  };

  const conflicts: Conflict[] = [];
  const checks: Totals[] = [];
  let totals: RunResult['totals'] = { work: noTotals, checks };
  try {
    let from = base;
    let start = await store.loadVersion(from);
    const done = await work(start, request, 'work');
    totals = { work: done.totals, checks };
    let { text: answer, snapshot } = done;
    if (!changed(start, snapshot)) {
      const status = await store.endRun(id, 'answered', answer) ? 'answered' : 'stopped';
      return { status, answer, conflicts, totals };
    }

    for (let count = 0; count < (options.maxChecks ?? 2); count++) {
      const version = await store.createVersion(draft, 'service');
      const now = await store.loadVersion(version);
      if (!changed(start, now)) break;
      const merged = merge(start, now, snapshot);
      conflicts.push(...merged.conflicts);
      options.onMerged?.(merged);
      const again = await work(merged, checkMessage(request, answer, start, now, snapshot, merged), 'check');
      checks.push(again.totals);
      // If it changed nothing, what it said before is still true, and says more about the work.
      if (changed(merged, again.snapshot)) answer = again.text;
      // What it lands now builds on the authors' latest version.
      [from, start, snapshot] = [version, now, again.snapshot];
    }
    await check();
    const landing = await server.land(draft, { id, author, run: id, work: await store.saveWork(draft, from, author, snapshot) });
    return { status: 'landed', answer, landing, conflicts, totals };
  } catch (error) {
    if (error instanceof Stopped || await store.runStatus(id) === 'stopped') {
      return { status: 'stopped', answer: '', conflicts, totals };
    }
    await store.endRun(id, 'failed', (error as Error).message);
    throw error;
  }
}

const noTotals: Totals = { steps: 0, toolCalls: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, reasoningTokens: 0 };

function changed(before: Snapshot, after: Snapshot): boolean {
  return whatChanged(before, after).length > 0;
}

/** The core's description of what changed, by address, as the agent's own edits are described to it. */
function whatChanged(before: Snapshot, after: Snapshot): Record<string, unknown>[] {
  return compareProjects(toProject(before), toProject(after), defaultSchema).map(({ words: _, $id: __, ...change }) => change);
}

/** Conflicts by address, with both versions of the words. */
function describeConflicts(conflicts: readonly Conflict[], merged: Merged, start: Snapshot): Record<string, unknown>[] {
  const fields = textFields(merged.tree);
  const nodes = [indexTree(merged.tree), indexTree(start.tree)];
  const address = (node: string) => nodes.map((index) => index.get(node)?.address).find((found) => found !== undefined);
  return conflicts.map((conflict) => {
    switch (conflict.kind) {
      case 'text': return {
        problem: 'You both changed the same words. The writers\' are in the project; yours are not.',
        address: fields.get(conflict.text)?.address ?? 'a note',
        words: conflict.parts.map(({ base, draft, incoming }) => ({ before: base, writers: draft, yours: incoming })),
      };
      case 'deleted': return { problem: 'The writers deleted this, and you had changed it. It stays deleted.', was: address(conflict.node) };
      case 'kept': return { problem: 'You deleted this, and the writers had changed it. It is still in the project.', address: address(conflict.node) };
      case 'moved': return { problem: 'The writers moved this, or deleted the place you moved it to. It is where they have it.', address: address(conflict.node) };
      case 'field': return { problem: 'You both changed this field. The writers\' version is in the project.', address: `${address(conflict.node)}/${conflict.field}` };
      case 'note': return { problem: 'One of you removed a note that the other changed.' };
    }
  });
}

export function checkMessage(request: string, answer: string, start: Snapshot, now: Snapshot, done: Snapshot, merged: Merged): string {
  const list = (items: readonly unknown[]) => items.map((item) => `- ${JSON.stringify(item)}`).join('\n') || '- (none)';
  const conflicts = describeConflicts(merged.conflicts, merged, start);
  return `You have been working on this request from the writers:

> ${request.replace(/\n/g, '\n> ')}

You finished, and said: "${answer}"

While you worked, the writers went on editing. The project now holds their changes and yours together. Check that it still does what they asked, and fix it where it does not.

What the writers changed meanwhile:
${list(whatChanged(start, now))}

What you changed:
${list(whatChanged(start, done).map(({ kind, address, from, to }) => ({ kind, address, from, to })))}
${conflicts.length ? `\nWhere the two could not be combined:\n${list(conflicts)}\n` : ''}
The writers' changes are deliberate. Keep their wording, and change it only as far as the request itself requires. Where your version was not used, apply the request again to the writers' words, if it still makes sense. Look only at what is listed here and what it affects. If the lists already show that nothing needs fixing, use no tools at all. Then tell the writers, in one or two sentences, what you did about their request as a whole, not only in this check, and anything they should look at. They will read only this message.`;
}
