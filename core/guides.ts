/**
 * Type guides: what each type of node usually holds, and in what order to show it.
 * They are advice. Nothing is refused because it does not match one, and a node
 * needs no guide. These are built in, for plays, until projects hold their own
 * (docs/type-guides.md).
 *
 * Annotations are different. The app depends on their form, so it is enforced.
 */

/** The slug of a type's guide. There may be no such guide. */
export type NodeType = string;

export type FieldSpec =
  /** `format` is the extension of its file, if it is exported to one; default txt. */
  | { readonly kind: 'text'; readonly optional?: boolean; readonly format?: 'md' }
  | { readonly kind: 'value'; readonly description: string; readonly check: (value: unknown) => boolean }
  | { readonly kind: 'node'; readonly type?: NodeType | undefined }
  | { readonly kind: 'collection'; readonly type?: NodeType | undefined }
  | { readonly kind: 'record'; readonly fields: TypeFields };

export type TypeFields = Readonly<Record<string, FieldSpec>>;

const text: FieldSpec = { kind: 'text' };
const optionalText: FieldSpec = { kind: 'text', optional: true };

const guides: Readonly<Record<NodeType, TypeFields>> = {
  play: {
    treatment: optionalText,
    script: { kind: 'node', type: 'script' },
    transcript: { kind: 'collection' },
    fragments: { kind: 'collection' },
  },
  script: {
    title: text,
    subtitle: text,
    author: text,
    characters: { kind: 'collection', type: 'character' },
    acts: { kind: 'collection', type: 'act' },
  },
  act: { title: text, scenes: { kind: 'collection', type: 'scene' } },
  scene: { title: text, text, beats: { kind: 'collection', type: 'beat' } },
  beat: { text },
  character: { name: text, description: optionalText },
};

export const guidedTypes: readonly NodeType[] = Object.keys(guides);

export function guideFor(type: NodeType | undefined): TypeFields | undefined {
  return type !== undefined && Object.hasOwn(guides, type) ? guides[type] : undefined;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function offset(value: unknown): boolean {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

const boolean: FieldSpec = { kind: 'value', description: 'boolean', check: (v) => typeof v === 'boolean' };
const count: FieldSpec = { kind: 'value', description: 'non-negative integer', check: offset };

/** The type of every node in the root's `annotations`, and of no other. */
export const annotationType = 'annotation';

export const annotationFields: TypeFields = {
  target: {
    kind: 'value', description: 'text reference outside annotations',
    check: (v) => isRecord(v) && isRecord(v.$ref) && typeof v.$ref.nodeId === 'string'
      && typeof v.$ref.field === 'string' && typeof v.$ref.path === 'string'
      && v.$ref.path !== 'annotations' && !v.$ref.path.startsWith('annotations/'),
  },
  body: { kind: 'text', format: 'md' },
  resolved: boolean,
  range: {
    kind: 'value', description: 'null or {from, to}',
    check: (v) => v === null || (isRecord(v) && offset(v.from) && offset(v.to) && (v.from as number) < (v.to as number)),
  },
  touched: boolean,
  source: {
    kind: 'record',
    fields: {
      version: {
        kind: 'value', description: 'sha256 version', check: (v) => typeof v === 'string' && /^sha256:[0-9a-f]{64}$/.test(v),
      },
      text,
      from: count,
      to: count,
    },
  },
};
