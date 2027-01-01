import { AgentTools } from '../../agent/adapter.ts';
import { toolDefinitions } from '../../agent/tools.ts';
import type { FunctionTool } from '../../agent/tools.ts';
import type { PlacedAnnotation, Snapshot } from '../../core/merge.ts';
import { defaultSchema, deriveSlug, freeSlug, textsWithin, textVersion } from '../../core/project.ts';
import type { ProjectModel } from '../../core/project.ts';
import { ProjectSession } from '../../core/session.ts';
import { indexTree } from './tree.ts';
import type { Node, Tree } from './tree.ts';

/**
 * An agent's own copy of a draft, in memory. The core keeps notes in the project,
 * and drafts keep them beside it, so they are converted here and back again.
 */

type Json = any;

function slugOf(note: string): string {
  try {
    return deriveSlug(note, 5);
  } catch {
    return 'note';
  }
}

/** Every text field in a tree, by its text's ID. */
export function textFields(tree: Tree): Map<string, { readonly node: string; readonly field: string; readonly address: string }> {
  const fields = new Map<string, { node: string; field: string; address: string }>();
  for (const [id, { node, address }] of indexTree(tree)) {
    for (const [field, value] of Object.entries(node)) {
      const text = (value as { $text?: unknown } | null)?.$text;
      if (typeof text === 'string') fields.set(text, { node: id, field, address: address ? `${address}/${field}` : field });
    }
  }
  return fields;
}

export function toProject({ tree, texts, annotations }: Snapshot): ProjectModel {
  const fields = textFields(tree);
  const words = new Map([...fields.keys()].map((id) => [id, texts.get(id)!]));
  const notes: Json[] = [];
  for (const { id, text, range, quote, body, resolved } of annotations) {
    const { node, field, address } = fields.get(text)!;
    const note = texts.get(body)!;
    words.set(body, note).set(`quote-${id}`, quote);
    notes.push({
      $id: id, $slug: freeSlug(slugOf(note), notes.map(({ $slug }) => $slug)),
      target: { $ref: { nodeId: node, field, path: address } },
      body: { $text: body },
      resolved, range: range && { ...range }, touched: (range ? texts.get(text)!.slice(range.from, range.to) : '') !== quote,
      // Only the quoted words are kept, not the whole text that they came from.
      source: { version: textVersion(quote), text: { $text: `quote-${id}` }, from: 0, to: quote.length },
    });
  }
  return { document: { ...tree, annotations: notes }, texts: words };
}

/** The version that a project came from tells who wrote each note. */
export function fromProject({ document, texts: words }: ProjectModel, before: Snapshot, author: string): Snapshot {
  const tree: Tree = { ...document, annotations: [] };
  const texts = new Map([...textsWithin(tree)].map((id) => [id, words.get(id)!]));
  const ids = new Map([...textFields(tree)].map(([text, { node, field }]) => [`${node}/${field}`, text]));
  const authors = new Map(before.annotations.map((annotation) => [annotation.id, annotation.author]));
  const annotations = (document.annotations as Json[]).flatMap(({ $id: id, target: { $ref: target }, body: { $text: body }, resolved, range, source }): PlacedAnnotation[] => {
    const text = ids.get(`${target.nodeId}/${target.field}`);
    if (!text) return []; // Its text was deleted.
    texts.set(body, words.get(body)!);
    return [{
      id, author: authors.get(id) ?? author, text, range, body, resolved,
      quote: words.get(source.text.$text)!.slice(source.from, source.to),
    }];
  });
  return { tree, texts, annotations };
}

/** The tools that make sense in a workspace, which has no history of its own. */
export const workspaceTools: readonly FunctionTool[] = toolDefinitions.filter(({ name }) => !['changes', 'status', 'history', 'commit'].includes(name));

export class Workspace {
  readonly tools: AgentTools;
  readonly #start: Snapshot;
  readonly #session: ProjectSession;

  constructor(start: Snapshot) {
    this.#start = start;
    // Nothing needs saving: a run that is interrupted starts again.
    this.#session = new ProjectSession(toProject(start), defaultSchema, { save: async () => undefined });
    this.tools = new AgentTools(this.#session);
  }

  /** What the agent has made of it. */
  result(author: string): Snapshot {
    return fromProject(this.#session.model, this.#start, author);
  }
}
