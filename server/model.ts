import type { PlacedAnnotation, Snapshot, Tree } from '../core/merge.ts';
import { defaultSchema, deriveSlug, freeSlug, resolveAddress, textVersion, walkProject } from '../core/project.ts';
import type { ProjectModel, WalkItem } from '../core/project.ts';

/**
 * Converts between a version and the core's model. They differ only in annotations:
 * the core keeps them in the tree, and drafts keep them beside it. The core needs
 * its form to read and write files, and for the tools that agents use.
 */

type TextField = Extract<WalkItem, { kind: 'textField' }>;
type Json = any;

function textFields(tree: Tree, texts: ReadonlyMap<string, string>): TextField[] {
  const model = { document: tree, texts };
  return [...walkProject(model, resolveAddress(model, '', defaultSchema), defaultSchema)].filter((item) => item.kind === 'textField');
}

function slugOf(note: string): string {
  try {
    return deriveSlug(note, 5);
  } catch {
    return 'note';
  }
}

export function toModel({ tree, texts, annotations }: Snapshot): ProjectModel {
  const fields = new Map(textFields(tree, texts).map((field) => [field.textId, field]));
  const words = new Map([...fields.values()].map(({ textId, text }) => [textId, text]));
  const notes: Json[] = [];
  for (const { id, text, range, quote, body, resolved } of annotations) {
    const { owner, fieldPath, address, text: target } = fields.get(text)!;
    const note = texts.get(body)!;
    const original = crypto.randomUUID();
    words.set(body, note).set(original, quote);
    notes.push({
      $id: id, $slug: freeSlug(slugOf(note), notes.map(({ $slug }) => $slug)),
      target: { $ref: { nodeId: owner.id, field: fieldPath.join('/'), path: address } },
      body: { $text: body }, resolved, range: range && { ...range },
      touched: (range ? target.slice(range.from, range.to) : '') !== quote,
      // Drafts keep only the quoted words, not the whole text that they came from.
      source: { version: textVersion(quote), text: { $text: original }, from: 0, to: quote.length },
    });
  }
  return { document: { ...tree, annotations: notes }, texts: words };
}

export interface FromModel {
  readonly contents: Snapshot;
  /** Annotations on texts that no longer exist. A version has no place for them. */
  readonly lost: readonly { readonly note: string; readonly quote: string; readonly path: string }[];
}

/** The model must be valid. It does not say who wrote an annotation, so `author` does. */
export function fromModel({ document, texts: words }: ProjectModel, author: string): FromModel {
  const tree: Tree = { ...document, annotations: [] };
  const fields = textFields(tree, words);
  const texts = new Map(fields.map(({ textId, text }) => [textId, text]));
  const ids = new Map(fields.map(({ owner, fieldPath, textId }) => [`${owner.id}/${fieldPath.join('/')}`, textId]));
  const annotations: PlacedAnnotation[] = [];
  const lost: { note: string; quote: string; path: string }[] = [];
  for (const { $id: id, target: { $ref: target }, body: { $text: body }, resolved, range, source } of document.annotations as Json[]) {
    const text = ids.get(`${target.nodeId}/${target.field}`);
    const note = words.get(body)!;
    const quote = words.get(source.text.$text)!.slice(source.from, source.to);
    if (!text) {
      lost.push({ note, quote, path: target.path });
      continue;
    }
    texts.set(body, note);
    annotations.push({ id, author, text, range, quote, body, resolved });
  }
  return { contents: { tree, texts, annotations }, lost };
}
