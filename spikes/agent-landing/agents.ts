import type { ModelClient } from '../../agent/loop.ts';
import { treeChanges } from '../../core/merge.ts';
import type { Conflict, Snapshot } from '../../core/merge.ts';
import { visibleChanges } from '../../core/textmerge.ts';
import type { VisibleChange } from '../../core/textmerge.ts';
import { runAgent } from './run.ts';
import type { DraftServer } from './server.ts';
import type { DraftStore, Landing } from './store.ts';
import { indexTree } from './tree.ts';
import { textFields } from './workspace.ts';

/**
 * The agent runs in each draft, as everyone in it sees them. Kept in memory here; a
 * real service would read them from the `run` and `landing` tables.
 */

/** Something that the merge could not settle, for a person to look at. */
export interface Question {
  readonly message: string;
  /** For two versions of the same words: the text, and what is there now and what is not. */
  readonly text?: string;
  readonly parts?: readonly { readonly kept: string; readonly other: string }[];
  /** The landing or undo that this came from. */
  readonly landing: string;
}

export interface RunView {
  readonly id: string;
  readonly by: string;
  /** Which model it uses: `scripted` or `real`. */
  readonly model: string;
  readonly request: string;
  readonly status: 'working' | 'checking' | 'landed' | 'undone' | 'answered' | 'stopped' | 'failed';
  /** What it is doing now. */
  readonly doing?: string;
  readonly answer?: string;
  readonly tokens?: number;
  /** How many things it changed. */
  readonly changes?: number;
  readonly questions: readonly Question[];
}

/** One thing that a landing changed. */
export interface ChangeView {
  readonly where: string;
  /** The scene to open to see it. */
  readonly scene?: string;
  readonly what?: string;
  readonly text?: string;
  readonly parts?: readonly VisibleChange[];
}

type Json = any;
const doing: Record<string, string> = { outline: 'Looking at the outline', read: 'Reading', search: 'Searching', more: 'Reading on', describe: 'Reading', edit: 'Editing' };

/** What to call a node, and the scene that holds it. */
function naming({ tree, texts }: Pick<Snapshot, 'tree' | 'texts'>) {
  const nodes = indexTree(tree);
  const title = (id: string): string => {
    const { node, type } = nodes.get(id)!;
    const text = ((node as Json).title ?? (node as Json).name ?? (node as Json).text)?.$text as string | undefined;
    const words = (text && texts.get(text)) || type;
    return words.length > 50 ? `${words.slice(0, 50)}…` : words;
  };
  const sceneOf = (id: string): string | undefined => {
    for (let at = nodes.get(id); at; at = at.position && nodes.get(at.position.parent)) if (at.type === 'scene') return at.node.$id;
    return undefined;
  };
  return { nodes, title, sceneOf };
}

const fieldNames: Record<string, string> = { 'scene/text': '', 'scene/title': 'title', 'beat/text': 'beat', 'act/title': 'title', 'character/description': 'description', 'character/name': 'name' };

/** Where a text is, in words such as "I.2 - The Cigarette Case, beat". */
function whereIs(snapshot: Pick<Snapshot, 'tree' | 'texts'>, text: string): { where: string; scene?: string } {
  const field = textFields(snapshot.tree).get(text);
  if (!field) return { where: 'A note' };
  const { nodes, title, sceneOf } = naming(snapshot);
  const scene = sceneOf(field.node);
  const kind = fieldNames[`${nodes.get(field.node)!.type}/${field.field}`] ?? field.field;
  return { where: [title(scene ?? field.node), kind].filter(Boolean).join(', '), ...(scene ? { scene } : {}) };
}

export function describeLanding(before: Snapshot, after: Snapshot): ChangeView[] {
  const [old, now] = [naming(before), naming(after)];
  const views: ChangeView[] = [];
  for (const { op, node } of treeChanges(before.tree, after.tree)) {
    const names = op === 'remove' ? old : now;
    const what = { insert: 'Added', move: 'Moved', remove: 'Deleted', edit: 'Changed', rename: '' }[op];
    const scene = names.sceneOf(node);
    if (what) views.push({ where: `${names.nodes.get(node)!.type}: ${names.title(node)}`, what, ...(scene && op !== 'remove' ? { scene } : {}) });
  }
  const fields = textFields(after.tree);
  for (const text of fields.keys()) {
    const [was, is] = [before.texts.get(text), after.texts.get(text)!];
    if (was !== undefined && was !== is) views.push({ ...whereIs(after, text), text, parts: visibleChanges(was, is) });
  }
  const notes = new Map(before.annotations.map((note) => [note.id, note]));
  for (const { id, text, body, resolved } of after.annotations) {
    const note = notes.get(id);
    if (note?.resolved === resolved) continue;
    views.push({ ...whereIs(after, text), what: `${!note ? 'Added a note' : resolved ? 'Resolved a note' : 'Reopened a note'}: ${after.texts.get(body)}` });
  }
  return views;
}

function questionsOf({ request: landing, conflicts }: Landing, after: Snapshot, before: Snapshot, undo?: 'undo' | 'redo'): Question[] {
  const [now, old] = [naming(after), naming(before)];
  const title = (node: string) => `"${now.nodes.has(node) ? now.title(node) : old.nodes.has(node) ? old.title(node) : 'Something'}"`;
  const theirs = undo === 'undo' ? 'the original' : 'the agent\'s version';
  return conflicts.flatMap((conflict: Conflict): Question[] => {
    switch (conflict.kind) {
      case 'text': return [{
        landing, text: conflict.text, message: `${whereIs(after, conflict.text).where}: someone had changed these words, so they stayed. You can use ${theirs} instead.`,
        parts: conflict.parts.map(({ draft, incoming }) => ({ kept: draft, other: incoming })),
      }];
      case 'kept': return [{ landing, message: `${title(conflict.node)} was to be deleted, but someone had changed it, so it stayed.` }];
      // Undoing part of something that is gone needs nobody's attention.
      case 'deleted': return undo ? [] : [{ landing, message: `${title(conflict.node)} was deleted meanwhile, so the agent's changes to it are not used.` }];
      case 'moved': return [{ landing, message: `${title(conflict.node)} was moved by someone else, and stayed there.` }];
      case 'field': return [{ landing, message: `${title(conflict.node)}: someone else had changed its ${conflict.field}, which stayed.` }];
      case 'note': return [{ landing, message: 'A note that someone had changed stayed.' }];
    }
  });
}

export interface AgentsOptions {
  readonly store: DraftStore;
  readonly server: () => DraftServer;
  readonly models: Readonly<Record<string, ModelClient>>;
  readonly instructions: string;
}

export class Agents {
  readonly #options: AgentsOptions;
  readonly #runs = new Map<string, RunView & { readonly draft: string }>();

  constructor(options: AgentsOptions) {
    this.#options = options;
  }

  list(draft: string): RunView[] {
    return [...this.#runs.values()].filter((run) => run.draft === draft).map(({ draft: _, ...run }) => run);
  }

  #update(id: string, change: Partial<RunView>): void {
    const run = { ...this.#runs.get(id)!, ...change };
    this.#runs.set(id, run);
    this.#options.server().broadcast(run.draft, { type: 'runs', runs: this.list(run.draft) });
  }

  start(draft: string, { request, by, model, scene }: { request: string; by: string; model: string; scene?: string }): string {
    const { store, server, models, instructions } = this.#options;
    const client = models[model];
    if (!client) throw new Error(`No model ${model}.`);
    const id = crypto.randomUUID();
    this.#runs.set(id, { id, draft, by, model, request, status: 'working', doing: 'Starting', questions: [] });
    this.#update(id, {});
    let tokens = 0;
    const context = scene ? this.#context(draft, scene) : Promise.resolve(undefined);
    void context.then((words) => runAgent({
      store, server: server(), client, instructions, draft, id, request, author: 'Agent', ...(words ? { context: words } : {}),
      onEvent: (event, part) => {
        if (event.kind === 'response') tokens += (event.usage?.input_tokens ?? 0) + (event.usage?.output_tokens ?? 0);
        if (this.#runs.get(id)!.status === 'stopped') return;
        const status = part === 'work' ? 'working' : 'checking';
        this.#update(id, { status, tokens, ...(event.kind === 'toolCall' ? { doing: doing[event.name] ?? 'Working' } : {}) });
      },
    })).then(async (result) => {
      if (result.status !== 'landed') return this.#update(id, { status: result.status, answer: result.answer, tokens });
      await this.#show(id, result.landing!, { status: 'landed', answer: result.answer, tokens });
    }).catch((error: unknown) => {
      console.error(error);
      this.#update(id, { status: 'failed', answer: (error as Error).message });
    });
    return id;
  }

  async #context(draft: string, scene: string): Promise<string | undefined> {
    const { tree, texts } = await this.#options.store.loadVersion(await this.#options.store.createVersion(draft, 'service'));
    const { nodes, title } = naming({ tree, texts });
    return nodes.has(scene) ? `The writer has the scene "${title(scene)}" open, at ${nodes.get(scene)!.address}` : undefined;
  }

  async #show(id: string, landing: Landing, change: Partial<RunView>, undo?: 'undo' | 'redo'): Promise<void> {
    const { store } = this.#options;
    const [before, after] = [await store.loadVersion(landing.before), await store.loadVersion(landing.after)];
    const first = change.status === 'landed' && !undo;
    this.#update(id, { ...change, questions: questionsOf(landing, after, before, undo), ...(first ? { changes: describeLanding(before, after).length } : {}) });
    if (first) this.#landings.set(id, landing);
  }

  readonly #landings = new Map<string, Landing>();

  async stop(id: string): Promise<void> {
    if (await this.#options.store.endRun(id, 'stopped')) this.#update(id, { status: 'stopped' });
  }

  async changes(id: string): Promise<ChangeView[]> {
    const landing = this.#landings.get(id)!;
    return describeLanding(await this.#options.store.loadVersion(landing.before), await this.#options.store.loadVersion(landing.after));
  }

  /** Undoes or redoes all that a run did, or what it did to one text. */
  async undo(id: string, { by, redo = false, text }: { by: string; redo?: boolean; text?: string }): Promise<void> {
    const { draft } = this.#runs.get(id)!;
    const landing = await this.#options.server().undo(draft, {
      id: crypto.randomUUID(), landing: this.#landings.get(id)!.request, author: by, redo, ...(text ? { text } : {}),
    });
    await this.#show(id, landing, text ? {} : { status: redo ? 'landed' : 'undone' }, redo ? 'redo' : 'undo');
  }

  /** Uses the other version of some words. */
  async choose(id: string, { by, landing, text }: { by: string; landing: string; text: string }): Promise<void> {
    const { draft, questions } = this.#runs.get(id)!;
    const { store, server } = this.#options;
    const chosen = await server().choose(draft, { id: crypto.randomUUID(), landing, author: by, text });
    // If someone has changed the same words again, there is a new question.
    const again = questionsOf(chosen, await store.loadVersion(chosen.after), await store.loadVersion(chosen.before));
    this.#update(id, { questions: [...questions.filter((question) => question.text !== text), ...again] });
  }

  dismiss(id: string): void {
    this.#update(id, { questions: [] });
  }
}
