/**
 * Tool definitions given to the model, in the Responses API's function-tool
 * shape. Descriptions are condensed from the Tools section of
 * agent/brief.md; the brief and these must name the same parameters, and
 * the parameters must match api.ts's toolArguments, less `revision`, which the
 * adapter supplies (agent.test.ts checks both).
 *
 * Schemas are not strict: optional arguments are simply omitted, and invoke
 * validates arguments and returns errors the model can act on.
 */

export interface FunctionTool {
  readonly type: 'function';
  readonly name: string;
  readonly description: string;
  readonly strict: false;
  readonly parameters: {
    readonly type: 'object';
    readonly properties: Readonly<Record<string, unknown>>;
    readonly required: readonly string[];
    readonly additionalProperties: false;
  };
}

function tool(name: string, description: string, properties: Record<string, unknown>, required: string[] = []): FunctionTool {
  return { type: 'function', name, description, strict: false, parameters: { type: 'object', properties, required, additionalProperties: false } };
}

const string = (description: string) => ({ type: 'string', description });
const integer = (description: string) => ({ type: 'integer', description });
const boolean = (description: string) => ({ type: 'boolean', description });
const strings = (description: string) => ({ type: 'array', items: { type: 'string' }, description });
const lineRange = (description: string) => ({
  type: 'object', description, additionalProperties: false, required: ['from', 'to'],
  properties: { from: { type: 'integer' }, to: { type: 'integer' } },
});

export const toolDefinitions: readonly FunctionTool[] = [
  tool('outline',
    'Lists a node\'s or collection\'s descendants in narrative order. Each entry has address, type, depth, position (1-based, '
    + 'for members of a collection), title or short fields or a preview, childCount per collection, and textChars per text field.', {
      address: string('A node or collection address; "" is the root.'),
      depth: integer('Levels below the target to include; default 1.'),
      limit: integer('Entries per page; default 50, max 200.'),
      ids: boolean('Include each entry\'s stable $id; default false.'),
    }, ['address']),
  tool('read',
    'Reads one address. A node returns a summary of its fields and children; a text field returns numbered lines and '
    + 'lineCount (first 100 lines by default); a collection returns the same as outline.', {
      address: string('Any address.'),
      lines: lineRange('1-based inclusive line range; text fields only.'),
    }, ['address']),
  tool('search',
    'Finds text in text fields, in narrative order. Straight and curly quotes, dash variants, ellipses, and any whitespace '
    + '(including line breaks) match each other. Each match has address, line, range, the exact match text, and before and '
    + 'after excerpts.', {
      query: string('Text to find.'),
      scope: string('Address to search within; default "" (everything).'),
      types: strings('Only fields of these node types, for example ["scene"].'),
      fields: strings('Only these field names, for example ["title"].'),
      caseSensitive: boolean('When false, letters match regardless of case; default true.'),
      wholeWord: boolean('When true, matches may not start or end inside a word; default false.'),
      summary: boolean('Return per-field groups with counts instead of individual matches; default false.'),
      limit: integer('Matches, or groups, per page; default 20, max 200.'),
    }, ['query']),
  tool('more', 'Continues a truncated result.', {
    cursor: string('A truncation.next value.'),
    limit: integer('Page size for the continuation.'),
  }, ['cursor']),
  tool('describe', 'Returns the fields that a type of node usually has, and their kinds, or lists all types. This is a guide, not a rule.', {
    type: string('A node type; omit to list all types.'),
  }),
  tool('edit',
    'Changes the project. All operations in one call succeed together or none are applied. If the project changed since '
    + 'your last read, or you have not read anything yet in this turn, it fails with stale_revision: read again first.\n'
    + 'Operations (each an object with "op" and its arguments):\n'
    + '- replaceText: field (text field address), find, replace, expectedCount (default 1), lines ({from, to}, optional). '
    + 'find must match exactly expectedCount times, matching as search does (case-sensitive); with lines, only matches '
    + 'within those lines count. Words left unchanged keep the text\'s original quotes and line breaks.\n'
    + '- setField: field, value. Replaces a whole field\'s value.\n'
    + '- retitle: node, title. The node\'s address stays the same.\n'
    + '- annotate: field (text field address), slug (lowercase words joined by hyphens), body, and optionally find, findEnd, '
    + 'lines. Attaches a note at annotations/<slug> to the whole field, the text matching find (exactly once), the span '
    + 'from find to findEnd, or whole lines. Resolve it with setField on annotations/<slug>/resolved.\n'
    + '- setSlug: node, slug. Changes the last part of a node\'s address; descendants follow.\n'
    + '- freshenSlug: node. Derives the slug from the node\'s current title.\n'
    + '- move: node, toCollection, optionally through, and after or atStart. Moves a node, or with through the run of '
    + 'siblings from node to through, into a collection: after a sibling, first (atStart: true), or last.\n'
    + '- insert: collection, value, optionally label, and after or atStart. Adds a new node: value holds its $slug, '
    + 'fields, and optionally $type (no $id). Without $type, it gets the type of its collection.\n'
    + '- remove: node. Deletes a node and everything inside it, or a note at annotations/<slug>. Notes on removed text '
    + 'are kept but detached.\n'
    + '- addField: field (the new address), value. Gives a node a new field: words, a number, true or false, or a list of '
    + 'new nodes, such as []. The other operations work only on fields that a node already has.\n'
    + '- removeField: field. A list must be empty first.\n'
    + '- renameField: field, name. What is in the field, and its notes, stay with it.\n'
    + '- setType: node, type (null for none). Changes what a node is called, not its fields.\n'
    + 'Within one edit, addresses refer to the project as it was before the edit; to refer '
    + 'to a node inserted earlier in the same edit, give the insert a label such as @dinner and use @dinner or '
    + '@dinner/beats. A field added earlier in the same edit can be used by its address. Sibling slugs must be unique once the whole edit is applied, so one edit can swap two. '
    + 'Annotations follow the text they cover: replaceText keeps them attached, while setField and retitle replace a '
    + 'whole field and detach its annotations. To change only some occurrences of a repeated phrase, quote more context '
    + 'or use lines; dryRun shows what would change. The result has changes (with a diff and changed words for text) '
    + 'and notes; it shows exactly what changed, so there is no need to read again to check an edit. no_match '
    + 'means find was not found; ambiguous_match lists candidates with context.', {
      operations: {
        type: 'array', description: 'Operations applied in order.',
        items: {
          type: 'object', required: ['op'],
          properties: {
            op: {
              type: 'string',
              enum: ['replaceText', 'setField', 'retitle', 'annotate', 'setSlug', 'freshenSlug', 'move', 'insert', 'remove',
                'addField', 'removeField', 'renameField', 'setType'],
            },
          },
          additionalProperties: true,
        },
      },
      dryRun: boolean('Report the result without changing anything; default false.'),
    }, ['operations']),
  tool('changes',
    'Compares two states of the project: "working" (the current, possibly uncommitted state), "HEAD" (the last commit), '
    + 'or a commit ID. Lists changes in narrative order, by kind: added, removed, moved, reordered, slugChanged, '
    + 'typeChanged, listAdded, listRemoved, fieldRenamed, fieldChanged, textEdited (with a diff and changed words, each with its line), and annotation (remapped, touched, '
    + 'or detached). Use from="HEAD" to see what has changed since the last commit.', {
      from: string('"working", "HEAD", or a commit ID.'),
      to: string('Default "working".'),
      scope: string('Only this node and its descendants, or one field.'),
      limit: integer('Changes per page; default 50, max 200.'),
    }, ['from']),
  tool('status', 'Returns the last commit (head) and the number of uncommitted changes, counted by kind.', {}),
  tool('history',
    'Lists commits, newest first, with commit, summary, author, and time. With address, only commits that changed that '
    + 'node or field, followed through moves and renames.', {
      address: string('A node or field address in the current project.'),
      limit: integer('Commits per page; default 20, max 200.'),
    }),
  tool('commit',
    'Commits every uncommitted change with a one-line summary, and returns the new commit. Commit only when asked to. '
    + 'Read again before editing after a commit.', {
      summary: string('One line of at most 200 characters describing the change.'),
    }, ['summary']),
];
