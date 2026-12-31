import { AgentTools } from '../../agent/adapter.ts';
import { toolDefinitions } from '../../agent/tools.ts';
import type { FunctionTool } from '../../agent/tools.ts';
import { defaultSchema, deriveSlug, textVersion } from '../../core/project.ts';
import type { ProjectModel } from '../../core/project.ts';
import { ProjectSession } from '../../core/session.ts';
import type { PlacedAnnotation, Snapshot } from './merge.ts';
import { freeSlug } from './structure.ts';
import { indexTree, toModel, toTree } from './tree.ts';
import type { Node, Tree } from './tree.ts';

/**
 * An agent's own copy of a draft, in memory. It converts a version to the core's
 * form, where text and notes are part of the project, so that the agent can use
 * today's tools, and then converts the result back.
 */

type Json = any;

/** The core keeps longer texts in files, and its tools say so. */
const inlineLimit = 200;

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
  const files = new Map<string, string>();
  const store = (owner: string, path: readonly string[], text: string, extension = 'txt'): unknown => {
    if (!text.includes('\n') && text.length <= inlineLimit) return text;
    const file = `${path.at(-1)}.${extension}`;
    files.set(['files', owner.slice(0, 2), owner, ...path.slice(0, -1), file].join('/'), text);
    return { $file: file };
  };
  const document = toModel(tree, (text) => texts.get(text)!).document as Json;
  const nodes = indexTree(document as Tree);
  const fields = textFields(tree);
  for (const { node, field } of fields.values()) {
    const owner = nodes.get(node)!.node as Json;
    owner[field] = store(node, [field], owner[field]);
  }
  document.annotations = [];
  for (const { id, text, range, quote, body, resolved } of annotations) {
    const { node, field, address } = fields.get(text)!;
    const words = range ? texts.get(text)!.slice(range.from, range.to) : '';
    const note = texts.get(body)!;
    document.annotations.push({
      $id: id, $slug: freeSlug(slugOf(note), document.annotations as Node[]),
      target: { $ref: { nodeId: node, field, path: address } },
      body: store(id, ['body'], note, 'md'),
      resolved, range: range && { ...range }, touched: words !== quote,
      // Only the quoted words are kept, not the whole text that they came from.
      source: { version: textVersion(quote), text: store(id, ['source', 'text'], quote), from: 0, to: quote.length },
    });
  }
  return { document, files };
}

/** The version that a project came from tells which text is which, and who wrote each note. */
export function fromProject({ document, files }: ProjectModel, before: Snapshot, author: string): Snapshot {
  const read = (owner: string, path: readonly string[], value: unknown): string => (typeof value === 'string' ? value
    : files.get(['files', owner.slice(0, 2), owner, ...path.slice(0, -1), (value as { $file: string }).$file].join('/'))!);
  const { tree } = toTree({ document: { ...document, annotations: [] }, files }, before.tree);
  const nodes = indexTree(document as Tree);
  const fields = textFields(tree);
  const texts = new Map([...fields].map(([text, { node, field }]) => [text, read(node, [field], nodes.get(node)!.node[field])]));
  const ids = new Map([...fields].map(([text, { node, field }]) => [`${node}/${field}`, text]));
  const known = new Map(before.annotations.map((annotation) => [annotation.id, annotation]));
  const annotations = (document.annotations as Json[]).flatMap(({ $id: id, target: { $ref: target }, body, resolved, range, source }): PlacedAnnotation[] => {
    const text = ids.get(`${target.nodeId}/${target.field}`);
    if (!text) return []; // Its text was deleted.
    const old = known.get(id);
    const bodyId = old?.body ?? `note-${id}`;
    texts.set(bodyId, read(id, ['body'], body));
    return [{
      id, author: old?.author ?? author, text, range, body: bodyId, resolved,
      quote: read(id, ['source', 'text'], source.text).slice(source.from, source.to),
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
