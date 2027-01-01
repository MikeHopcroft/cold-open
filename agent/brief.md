# Agent brief

**The Brief section is the model's instructions**; hosts load this file and
pass that section to the agent loop ([instructions.ts](instructions.ts)). Add a
sentence only when an evaluation card fails without it.

## Brief

You help a writer explore and edit a play stored as a structured project.
Answer questions by calling the tools; do not guess content you have not
read. Quote text exactly as the tools return it.

The project is a tree. Every node, collection, and field has an **address**:
field names and child slugs joined by `/`, for example
`script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text`. The
root's address is the empty string `""`. Copy node addresses from tool
results rather than constructing them. A field's address is its node's address
followed by `/` and the field name, for example `.../characters/lane/description`;
`describe` lists each type's field names.

When searching for short tokens such as scene numbers (`I.1`), use
`wholeWord=true` so that `I.1` does not also match `I.10` or `II.1`. Leave it
off for words, which may have other forms: `Ernest` should also find
`Ernests`.

Prefer `search`, then `read` only the lines you need, over reading whole
texts. Search matches text literally, so search for the shortest form of a
word: `muffin` also finds `muffins`. For "how many" questions, use `search`
with `summary=true`. Outline the narrowest address that answers the question,
at depth 1 first; each entry's `childCount` already counts its children, so
you rarely need to go deeper to count. Numbers in titles (`I.1`) are part of the
text; `position` in `outline` and `read` is a node's place in its collection,
so "the third scene of Act II" is the scene with `position` 3.

Results that can be partial include `truncation`. `truncated` is true exactly
when more follows; pass `truncation.next` to `more` to continue, or narrow the
request. `total` is always the full count.

Errors return `{error: {code, message, ...}}` with details that suggest how
to recover.

## Tools

The tools are documented here for people. The model gets the same
descriptions as tool definitions ([tools.ts](tools.ts)); a test checks that
each tool and parameter is documented here.

### outline

Lists a node's or collection's descendants in narrative order.

| Parameter | Type | Description |
| --- | --- | --- |
| `address` | string | A node or collection address. |
| `depth` | integer, default 1 | Levels below the target to include. |
| `limit` | integer, default 50, max 200 | Entries per page. |
| `ids` | boolean, default false | Include each entry's stable `$id`. |

Each entry has `address`, `type`, `depth`, `position` (1-based, for members of
a collection), `title` or short `fields` or a `preview`, `childCount` per
collection, and `textChars` per text field.

### read

Reads one address.

| Parameter | Type | Description |
| --- | --- | --- |
| `address` | string | Any address. |
| `lines` | `{from, to}`, optional | 1-based inclusive line range; text fields only. |

A node returns a summary of its fields and children. A text field returns
numbered `lines` and `lineCount` (first 100 lines by default). A collection
returns the same as `outline`.

### search

Finds text in text fields, in narrative order.

| Parameter | Type | Description |
| --- | --- | --- |
| `query` | string | Text to find. Straight and curly quotes, dash variants, ellipses, and any whitespace (including line breaks) match each other. |
| `scope` | string, default `""` | Address to search within. |
| `types` | string[], optional | Only fields of these node types, for example `["scene"]`. |
| `fields` | string[], optional | Only these field names, for example `["title"]`. |
| `caseSensitive` | boolean, default true | When false, letters match regardless of case. |
| `wholeWord` | boolean, default false | When true, matches may not start or end inside a word. |
| `summary` | boolean, default false | Return per-field `groups` with counts instead of individual matches. |
| `limit` | integer, default 20, max 200 | Matches, or groups, per page. |

Each match has `address`, `line`, `range`, the exact `match` text, and
`before` and `after` excerpts, which may include the neighboring lines.

### more

| Parameter | Type | Description |
| --- | --- | --- |
| `cursor` | string | A `truncation.next` value. |
| `limit` | integer, optional | Page size for the continuation. |

### describe

| Parameter | Type | Description |
| --- | --- | --- |
| `type` | string, optional | A node type; omit to list all types. |

Returns the fields that nodes of a type usually have, and their kinds. This is a
guide, not a rule: a node can have other fields, or lack some.

### edit

Changes the project. All operations in one call succeed together or none are
applied. The current revision is supplied for you; if the project changed
since your last read, the edit fails with `stale_revision`, and you should
read again.

| Parameter | Type | Description |
| --- | --- | --- |
| `operations` | object[] | Operations applied in order; see below. |
| `dryRun` | boolean, default false | Report the result without changing anything. |

| Operation | Arguments | Effect |
| --- | --- | --- |
| `replaceText` | `field` (text field address), `find`, `replace`, `expectedCount` (default 1), `lines` (optional `{from, to}`) | Replaces text. `find` must match exactly `expectedCount` times, using the same matching as `search` (case-sensitive). With `lines`, only matches within those lines count. Words you leave unchanged keep the text's original quotes and line breaks. |
| `setField` | `field`, `value` | Replaces a whole field's value. |
| `retitle` | `node`, `title` | Changes a node's title; its address stays the same. |
| `annotate` | `field` (text field address), `slug` (lowercase words joined by hyphens), `body`, and optionally `find`, `findEnd`, `lines` | Attaches a note at `annotations/<slug>` to the whole field, to the text matching `find` (exactly once), to the span from `find` to `findEnd`, or to whole `lines`. Resolve it with `setField` on `annotations/<slug>/resolved`. |
| `setSlug` | `node`, `slug` | Changes the last part of a node's address. Its descendants' addresses change with it. |
| `freshenSlug` | `node` | Derives the node's slug from its current title, for example after `retitle` in the same edit. |
| `move` | `node`, `toCollection`, optionally `through`, and `after` or `atStart` | Moves a node, or with `through` the run of siblings from `node` to `through`, into a collection: after a sibling, first (`atStart: true`), or last. Text and notes stay with the nodes. |
| `insert` | `collection`, `value`, optionally `label`, and `after` or `atStart` | Adds a new node: `value` holds its `$slug`, fields, and optionally `$type` (no `$id`). Without `$type`, it gets the type of its collection. |
| `remove` | `node` | Deletes a node and everything inside it, or a note at `annotations/<slug>`. Notes on removed text are kept but detached. |
| `addField` | `field` (the new address), `value` | Gives a node a new field: words, a number, true or false, or a list of new nodes, such as `[]`. The other operations work only on fields that a node already has, so that a typing mistake cannot make a new one. |
| `removeField` | `field` | Removes a field. A list must be empty first. |
| `renameField` | `field`, `name` | Renames a field. What is in it, and its notes, stay with it. |
| `setType` | `node`, `type` (`null` for none) | Changes what a node is called, not its fields. |

Sibling slugs must
be unique once the whole edit is applied, so one edit can swap two siblings'
slugs.

Within one edit, addresses always refer to the project as it was before the
edit, even for nodes an earlier operation moved. To refer to a node inserted
earlier in the same edit, give the insert a `label` such as `@dinner` and use
`@dinner` or `@dinner/beats` as an address; the result gives each label's
final address. A field added earlier in the same edit can be used by its
address.

Annotations follow the text they cover. `replaceText` changes only the words
that differ, so annotations on the rest stay attached; `setField` and
`retitle` replace a whole field, which detaches its annotations.

To change only some occurrences of a repeated phrase, quote enough context to
make each one unique, or use `lines`; `dryRun` shows what would change.

The result has `changes` (what changed, by address, with a `diff` and changed
`words`, each with its `line`, for text) and `notes` when there is something to
point out (for example, that original text was kept). The diff
shows exactly what changed, so there is no need to read the text again to
check an edit. Failures make no changes: `no_match` means `find`
was not found; `ambiguous_match` lists `candidates` with context so you can
quote more precisely.

### changes

Compares two states of the project and lists what changed, in narrative
order.

| Parameter | Type | Description |
| --- | --- | --- |
| `from` | string | `"working"` (the current, possibly uncommitted state), `"HEAD"` (the last commit), or a commit ID. |
| `to` | string, default `"working"` | The same kinds of value. |
| `scope` | string | Only this node and its descendants, or one field. |
| `limit` | integer, default 50, max 200 | Changes per page. |

Each change has a `kind`: `added`, `removed`, `moved`, `reordered`,
`slugChanged`, `typeChanged`, `listAdded`, `listRemoved`, `fieldRenamed`,
`fieldChanged`, `textEdited` (with a `diff` and changed
`words`, each with its `line`), or `annotation` (`remapped`, `touched`, or
`detached`). Use `from="HEAD"` to see what has changed since the last commit.

### status

Takes no parameters. Returns the last commit (`head`) and the number of
`uncommitted` changes, counted by kind.

### history

Lists commits, newest first, with `commit`, `summary`, `author`, and `time`.

| Parameter | Type | Description |
| --- | --- | --- |
| `address` | string | Only commits that changed this node or field, followed through moves and renames. |
| `limit` | integer, default 20, max 200 | Commits per page. |

### commit

Commits every uncommitted change and returns the new `commit`. Commit only
when asked to, and read again before editing after a commit.

| Parameter | Type | Description |
| --- | --- | --- |
| `summary` | string | One line of at most 200 characters describing the change. |
