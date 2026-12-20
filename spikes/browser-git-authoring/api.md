# Exploration and editing API

**Status: implemented in this spike, which is now frozen; see
[findings](findings.md).** Not implemented: reads of past revisions
(`revision` on read tools), and `branch`, `switch`, and `merge`. This defines the API for
[stage 3 of the plan](plan.md#3-implement-a-small-exploration-and-editing-api).
The read tools (`outline`, `read`, `search`, `more`, `describe`) are
implemented in [api.ts](api.ts). `edit` is implemented in [edit.ts](edit.ts)
for `replaceText`, `setField`, `retitle`, `annotate`, `setSlug`,
`freshenSlug`, `insert`, `move`, and `remove`, writing through the
[journal](journal.ts). The change
tools (`changes`, `status`, `history`, `commit`) are implemented with
[changes.ts](changes.ts) and [history.ts](history.ts).
Scripted scenarios and the [agent loop](agent/loop.ts) call the same functions.
Implement each tool and operation only when a scenario needs it. Examples use
real [fixture](fixture/project.json) addresses, text, and counts, and the read
examples match [api.test.ts](api.test.ts). IDs are shortened, and revision
tokens, cursors, and commit IDs are illustrative.

## Design goals

The API is shaped for an agent working through tool calls:

- A small number of broad tools whose results contain what the next step needs.
- Flat, unambiguous arguments and one fixed response shape per call form.
- Explicit truncation; output is never silently shortened.
- Edits that quote expected text rather than compute offsets.
- Atomic edit batches that can be planned entirely from one read.
- Errors that identify the problem and how to recover.

## Addresses

Tools take logical addresses as defined in the
[schema contract](schema.md#logical-addresses-and-file-references). Addresses
are readable, never include file extensions, and can end at any of four kinds:

| Kind | Example |
| --- | --- |
| Node | `script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage` |
| Collection | `script/acts/act-i/scenes` |
| Text field | `script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text` |
| Value field | `annotations/check-name/resolved` |

Text fields hold text values, inline or in external files; value fields hold
other schema values. The schema determines each segment's kind, so parsing is
unambiguous. Every tool and operation declares the kinds, and where relevant
the node types, it accepts. Any other address is rejected with `wrong_kind`,
which reports the expected and actual kind and type.

Parameters are named for the kind they accept: `node`, `collection`, or
`field`, where `field` means a text or value field as each operation states.
Tool schemas then tell the caller what to pass. Tools that accept several
kinds, such as `read` and `outline`, use `address`.

Returned nodes include their `$id`, so callers can follow them after a move or
slug change; `outline` entries include it only when `ids` is true. Tools do not
accept `$id` in place of an address.

## Revisions

A revision is an opaque token naming one exact state of the working copy.
Every read returns one, and `edit` requires the revision its plan was based
on: it applies the batch only if the project is still in that state, and
otherwise rejects it with `stale_revision` and the current token.

This lets the API reject plans based on stale reads, including structural
operations that quoted text cannot protect, and keeps line numbers, offsets,
and cursors meaningful. Revisions are not commit IDs, because the working copy
changes many times between commits. They are not content hashes either: the
[annotation contract](schema.md#annotation-contract) requires rejecting stale
requests even when text has returned to earlier bytes. The spike can use a
per-workspace nonce plus a counter.

- Each successful `edit` returns a new revision. `commit` does not change
  content, but it moves `HEAD`, so it also returns a new revision; this
  expires cursors over `changes` and `history` that were computed against the
  old `HEAD`.
- Reads accept an optional `revision`, a commit ID, or `HEAD` to read history.
  Without it they read the current working copy. History reads are not
  implemented yet and return `unsupported`.
- Callers must pass back tokens they received and must not parse or construct
  them.

**Agent tools do not expose revisions.** The tool adapter remembers the latest
revision returned to that agent and supplies it to `edit` itself, so the model
never transcribes tokens. An edit is rejected if the project changed after the
agent's latest read. The adapter forgets its revision at the start of each
agent turn, so the agent must read before its first edit in a turn, much like
coding agents that require reading a file before editing it. It also forgets
it after a commit, which moves `HEAD`. Scripted callers
pass revisions explicitly.

## Truncation and continuation

Any result that can be partial includes a `truncation` object, even when it is
complete:

```ts
interface Truncation {
  truncated: boolean; // true exactly when more follows; next is then present
  reason?: 'limit' | 'depth' | 'lines' | 'chars';
  returned: number;   // items or lines included
  total: number;      // exact total available
  offset?: number;    // items before this page, on continuation pages
  next?: string;      // cursor for more()
}
```

- `truncated` means "more is available after this page", so it is true if
  and only if `next` is present. A last page, or a `read` whose requested
  lines reach the end of the field, is not truncated even though it shows
  only part of the whole.
- `total` is exact, so the caller can choose between paging and narrowing.
- Text is truncated only at line boundaries.
- In `outline`, a node at the depth limit keeps its `childCount`.

Defaults: `outline` returns 50 entries, `search` 20 matches, and `read` 100
lines; `limit` may be raised to 200.

Cursors are continuations, not query parameters. Only `more` accepts them:

```ts
more(args: { cursor: string; limit?: number })
```

A cursor records its tool, arguments, revision, and position, so `more`
returns the next part in the original tool's response shape, and a cursor
cannot be combined with mismatched arguments. `limit` sets the next page's
size, in lines for `read`. Cursors live in session memory:

- A cursor remains valid while the revision is unchanged, including across
  discussion with no edits. It then returns exactly what re-running the query
  would.
- After any edit it is rejected with `stale_revision`.
- Unknown, evicted, or forged cursors, including any from another session,
  are rejected with `invalid_cursor`. Each session keeps its 100 most recent
  cursors.

Stale cursors include the original query, so the caller can re-run it.

## Presentation order

`read`, `outline`, and `changes` present ordinary fields in each type's
presentation order, then any others alphabetically. Until type guides exist,
the order is the candidate table in
[schema-aware field ordering](schema.md#option-to-consider-schema-aware-field-ordering).
Storage keeps the serializer's alphabetical order, so presentation changes
never cause file diffs, and `changes` compares parsed values rather than key
order.

## Text matching

`search`, `replaceText`, and `annotate` (`find` and `findEnd`) share one
matcher in [textmatch.ts](textmatch.ts), so a quote that search finds also
works in an edit. Queries and text are compared after folding these
equivalences; results always report exact ranges and text from the original.

| Group | Equivalent |
| --- | --- |
| Single quotes | `'` `’` `‘` `‚` `‛` `′` `` ` `` `´` |
| Double quotes | `"` `“` `”` `„` `‟` `″` |
| Hyphen variants | `-`, U+2010 hyphen, U+2011 non-breaking hyphen; a hyphen never matches a dash |
| Dashes | `—` `–` `―` `‒` and `--` |
| Ellipses | `…`, `...`, and `. . .`; whitespace just before an ellipsis is optional |
| Whitespace | Any run of spaces, tabs, line breaks, and other Unicode spaces |
| Invisible characters | Soft hyphens, zero-width spaces and joiners, and byte-order marks are ignored |
| Compatibility forms | Other characters are compared after NFKC normalization, for example `ﬁ` and `fi` |

Case is folded only when a search sets `caseSensitive: false`; edits always
match case. Accents are not folded, and `æ` and `œ` match only themselves.
Italic markers such as `_is_` are literal: quote them as they appear in `read`
output. A match never splits a character that folds to several characters.
A [census test](textmatch.test.ts) fails if fixture text contains a non-ASCII
character that is neither in the table nor deliberately literal.

The fixture shows why this is needed: Project Gutenberg's scene text uses `’`,
while the beat summaries use `'`.

## Errors

In [api.ts](api.ts), `ProjectSession` methods throw `ProjectError` for scripted
callers. Its `invoke(tool, args)` method is the tool boundary: it rejects
unknown tools and argument names, and returns failures in this shape. Failed
calls make no changes.

```ts
interface ErrorResult {
  error: {
    code: ErrorCode;
    message: string;
    operation?: number;   // index within an edit batch
    address?: string;
    hint?: string;
    [detail: string]: unknown;
  };
  revision: string;       // current revision, unchanged by the failure
}
```

| Code | Meaning and details |
| --- | --- |
| `stale_revision` | The revision or cursor is not current; includes the current revision and, for cursors, the original query. |
| `invalid_cursor` | The cursor is unknown, evicted, or from another session. |
| `not_found` | No node, field, or batch label at `address`; includes the `parent` address and up to five `suggestions` that exist there. |
| `invalid_address` | The address violates the schema's syntax rules. |
| `wrong_kind` | The address is valid but the wrong kind or node type; includes `expected` and `actual`, and from `outline` on a field, the owning `node`. |
| `no_match` | `find` or `findEnd` text was not found. |
| `ambiguous_match` | The match count differs from what was required; includes `found` and `candidates` with their own `truncation`. |
| `collision` | The final state would contain a duplicate slug; includes the conflicting address and, for `freshenSlug`, the `derived` slug. |
| `invalid_slug` | The slug is empty, reserved, malformed, or its first word exceeds 64 characters; includes any `derived` slug. |
| `path_too_long` | A logical address exceeds a schema limit, or a physical path exceeds a host limit; includes `path`, `length`, and `limit`. |
| `schema_violation` | The final state would not match the schema; includes the field and rule. |
| `invalid_argument` | Arguments are malformed or inconsistent, for example `lines` with a node address. |
| `unsupported` | The tool or operation is not implemented yet. |

## Understanding structure

### `outline`

```ts
outline(args: { address: string; depth?: number; limit?: number; ids?: boolean; revision?: string })
```

Accepts a node or collection. Returns `node`, describing the target, and
`entries`, the nodes below it in narrative order to `depth` levels
(default 1). Entries are a flat list in tree order, each with its relative
`depth`, so `limit` and continuation apply to one sequence. Each entry has
`address`, `type`, `depth`, `childCount` per collection, and `textChars` per
text field, plus `$id` when `ids` is true; the target node always includes its
`$id`. Members of a collection, including the target, also have `position`,
their 1-based place in it. Positions are information only, not addresses, and
can differ from numbers in titles. Empty `childCount` and `textChars` are
omitted. Entries include `title` from a `title` or `name` field. Other inline,
single-line text fields up to 200 characters appear whole in `fields`, so
beats and character descriptions can be scanned without reading each one.
Entries with neither get a short `preview` of their first text field. A
collection target is described as `{address, kind: 'collection', type, count}`.

### `read`

```ts
read(args: { address: string; lines?: { from: number; to: number }; revision?: string })
```

The response depends on the address kind:

- **Node:** a summary. Inline single-line text fields up to 120 characters
  are shown whole; other text fields appear as
  `{address, storage, format, lineCount, preview}`. Value fields are shown
  whole. `children` lists each child node or collection with its address,
  kind, type, and count. `annotations` lists annotations targeting the node.
  A collection member also has its `position`. Empty `fields`, `children`, and
  `annotations` are omitted.
- **Text field:** `storage` (`inline` or `file`), `format` (`txt`, `md`, or
  null for inline), `lineCount`, 1-based numbered `lines`, `truncation`, and
  any annotations on that field with their line spans and a `quote` preview of
  the annotated text. `lines` selects a range;
  without it, the first 100 lines are returned. Line numbers are always
  included.
- **Value field:** `{value}`.
- **Collection:** the same as `outline` at depth 1.

`lines` is accepted only with a text field. Using it with a node fails with
`invalid_argument`, listing the node's text fields in `textFields`.

### `search`

```ts
search(args: {
  query: string; scope?: string; types?: string[]; fields?: string[];
  caseSensitive?: boolean; wholeWord?: boolean; summary?: boolean;
  limit?: number; revision?: string;
})
```

Search within `scope` (default: whole project), using
[text matching](#text-matching). There is no stemming or regex. Each match
has the text-field `address`, `line` (where the match starts), `range`
(half-open UTF-16 offsets within the field), `match` (the exact original
text, which may differ from the query in quotes, dashes, or whitespace), and
`before` and `after` excerpts of up to 40 characters, which may extend into
the previous and next lines; `range` is authoritative. `coverage` reports the
scope, any filters, and how many text fields were searched, so an empty result
is reliable.

- `caseSensitive` (default true): when false, letters match regardless of
  case, for example `lady bracknell` finds the `LADY BRACKNELL.` cue.
- `wholeWord` (default false): when true, a match may not continue a word at
  either end, so `lose` does not match inside `close`. The check applies only
  at query ends that are letters, digits, or underscores.
- `types` limits the search to text fields owned by those node types, for
  example `['scene']` to skip beats and characters.
- `fields` limits it to those field names relative to their node, for
  example `['title']` or `['text']`.
- `summary: true` returns `groups` instead of `matches`: one
  `{address, count, firstLine}` per text field with matches, plus
  `totalMatches`. Use it for "which" and "how many" questions; `limit` and
  continuation then apply to groups.

Search scans the in-memory project for the requested revision, which is
expected to take milliseconds at fixture scale. Revisit an index only for much
larger projects or ranked search.

Regex is deferred because prose is full of characters that are regex
metacharacters, so agents would often mis-escape them. Backtracking regex can
also stall without a timeout or linear-time engine, and multiline or
zero-width matches complicate ranges and coverage. A linear-time option can be
added if a scenario needs it.

### `describe`

```ts
describe(args: { type?: string })
```

Returns allowed fields in presentation order, child collections, text formats,
slug rules, and path limits for a node type, or a list of types without `type`.

## Understanding changes

### `changes`

```ts
changes(args: { from: string; to?: string; scope?: string; limit?: number })
```

Compares two snapshots (`working`, `HEAD`, or a commit ID of at least four
hex characters; `to` defaults to `working`). There is no Git CLI or
`git diff`: [history.ts](history.ts) loads a commit's `project.json` and
`files/` blobs with isomorphic-git, and [changes.ts](changes.ts) compares the
two models. Each `files/<shard>/<$id>/<field path>` file maps to its
node and field, and nodes are matched on `$id`, so moves and renames are
reported as such rather than as deletions and additions. Git snapshots remain
the authority; no operation log is involved. Loaded commits are cached per
session. The result names both sides (`HEAD` as `HEAD (<commit>)`) and pages
with `limit` (default 50) and `more`.

`scope` limits the result to a node and its descendants, or to one field. A
node that moved is in scope if either its old or new address is.

| `kind` | Details |
| --- | --- |
| `added` / `removed` | `address`, `type`, and title or preview |
| `moved` | `from` and `to` addresses |
| `reordered` | Collection address and new position |
| `slugChanged` | `from` and `to` addresses |
| `fieldChanged` | Value or single-line text field (up to 200 characters) `address`, `from`, `to` |
| `textEdited` | Text field `address`, a unified `diff` with two context lines, and `words` |
| `annotation` | An annotation's `address`, `effect` (`remapped`, `touched`, or `detached`), `target` text field, `range`, and `lines` in the current target text |

An annotation's `range` and `touched` are reported only through this kind,
not as field changes. A new annotation is reported as `added`, with the same
`target`, `range`, and `lines`. A detached annotation reports its last known
`target` address and a null `range`.

Changes are listed in narrative order, each node's fields in schema order,
then removals.

Text changes are computed with the `diff` function of `@codemirror/merge`.
Lines are diffed first, with each distinct line encoded as one character, and
formatted as unified hunks that merge when at most four unchanged lines
separate them. Changed lines are then diffed by character and widened to whole
words, giving `words`: a `{line, before, removed, added, after}` entry for each
change. `line` is the 1-based line in the newer text where the change starts,
so a caller can `read` there directly; `before` and `after` are up to 30
characters of context, cut at whole words. In prose, a one-word change then
does not require comparing whole paragraph lines. (The library's
`presentableDiff` did not widen changes such as `olite` → `roper` to whole
words, so the widening is the API's own.)
Diffs are only for presentation and are never used to remap annotations.

### `status`

```ts
status()
```

Returns the current revision, the `head` commit (`commit`, `summary`,
`time`), and the number of `uncommitted` changes. When there are any, it also
returns their count by `kind` and a hint to call `changes({ from: 'HEAD' })`
for details, keeping the routine check small.

### `history`

```ts
history(args: { address?: string; limit?: number })
```

Returns commits reachable from `HEAD`, newest first, with `commit`, `parent`,
`summary`, `author`, and `time`, paged with `limit` (default 20) and `more`.
With `address` (a node or field in the working copy), only commits that
changed it, each with its `changes` count. The node is followed by `$id`, so
commits made before a move or slug change are still found. The root commit
is included with `initial: true` when the node already existed. This loads
every commit, which is fine for a spike's short history.

`changes`, `status`, `history`, and `commit` need a session opened with
`openWritable`; read-only sessions return `unsupported`.

## Making changes

### `edit`

```ts
edit(args: { revision: string; operations: Operation[]; dryRun?: boolean })
```

Applies all operations or none, and returns the new `revision`, the `changes`
for the batch, annotation effects, `notes` when there are any, and `files`:
the repository paths `written`, and `deleted` when any were. With `dryRun`,
returns the same result with the current revision, without writing.

Edits require a session opened with `ProjectSession.openWritable`, which first
replays any journal left by an interrupted batch. Batches run one at a time,
in call order. Each batch is applied to a copy of the project, validated as a
whole, written through the [journal](journal.ts), and only then becomes the
session's state, so a failed batch leaves no trace in memory or on disk. A
batch that changes nothing returns the current revision with a note. If a
write fails after the journal is published, the error propagates and the
session keeps its previous state; reopening the session completes the batch.

The `changes` in an edit result are the comparison of the batch's base and
final states, in the same shape as the `changes` tool, so text edits include
their `diff` and `words`. Annotations on edited text are remapped as described
under `annotate` below.

A batch can be planned entirely from one read:

- **Addresses refer to the base revision.** Every address of an existing node
  or field resolves to the node at that address in the batch's base revision,
  even if an earlier operation in the batch moved or renamed it. Earlier
  operations never change what later addresses mean.
- **New nodes use batch labels.** `insert` can assign a `label`, which the
  caller writes with a leading `@` everywhere, for example `label: '@dinner'`.
  Later operations address the new node as `@dinner` or `@dinner/beats`.
  Labels are part of the caller's syntax, not an internal detail, because base
  addresses cannot name nodes that did not exist yet. `@` is outside the
  address alphabet, so labels cannot collide with addresses. A label without
  `@` is rejected with `invalid_argument`. Labels exist only within their
  batch; results report new nodes by address and `$id`.
- **Operations apply in order.** Positions are evaluated when each operation
  applies: `after` names a sibling by its base address or label, `atStart`
  places first, and the default appends at the end. Moving runs in order
  therefore builds the intended order.
- **Validation is on the final state.** Slug swaps, temporary duplicates, and
  temporarily invalid collections are allowed partway through; collisions and
  schema violations are reported before anything is written.
- An operation targeting a node that an earlier operation removed fails with
  `not_found` and its operation index.

| Operation | Arguments |
| --- | --- |
| `replaceText` | `field` (text), `find`, `replace`, `expectedCount` (default 1), `lines?` |
| `setField` | `field` (value or text), `value`; replacing a whole text field follows the annotation rules for full replacement |
| `insert` | `collection`, `value` (the new node), `label?`, `after?`, `atStart?` |
| `move` | `node`, `through?`, `toCollection`, `after?`, `atStart?` |
| `retitle` | `node`, `title`; the slug is unchanged |
| `freshenSlug` | `node`; derives the slug from the current title |
| `setSlug` | `node`, `slug` |
| `remove` | `node`, including annotations |
| `annotate` | `field` (text), `slug`, `body`, and a target form below |

`remove` deletes a collection member with every node inside it and their
text files; nodes outside collections, such as `script`, cannot be removed
(`wrong_kind`). `remove` on `annotations/<slug>` deletes that annotation.
Annotations on removed text are not deleted: they are detached (`range`
null, `touched` true) and keep their target's identity and last known path as
evidence, per the [annotation contract](schema.md#annotation-contract). The
result reports a `removed` change for each deleted node, an `annotation`
change for each detached annotation, the deleted files, and a note counting
both.

`after` and `through` are sibling node addresses or labels. `move` with
`through` moves the contiguous run of siblings from `node` to `through` in
their base order. Both must be base addresses in the same collection, with
`through` at or after `node`.

`insert` places `value` in a collection: an object with the new node's
`$slug` and fields, possibly with nested child nodes. The API assigns a fresh
`$id` to the node and every node inside it, so `value` must not contain
`$id`, and stores each text field inline or, when multiline or longer than
200 characters, by identity under the new node's folder. Text fields in
`value` must be strings. `move` keeps every identity: text files, and the
annotations on the moved text, stay with the nodes, so a move writes only
`project.json`, and annotation references follow. A node moves only into a
collection of its own type (`wrong_kind`), never into itself or its own
descendants, and `after` must name a node already in the destination
collection and not one being moved. Annotations are created with `annotate`;
`insert` and `move` refuse the `annotations` collection. Slugs of inserted
and moved nodes are checked on the final state like renames, so a collision
names the operation that placed the node. The result's notes end with each
label's final address and `$id`, and `changes` reports `added` and `moved`
nodes in the final state's narrative order.

`setSlug` and `freshenSlug` change a collection member's own slug; nodes
outside collections, such as `script`, have none (`wrong_kind`). The node's
descendants' addresses follow it, and because text is
[stored by identity](schema.md#physical-storage-by-identity) no files move:
only `project.json` is written. The result reports a `slugChanged` change and
a note giving the new address; annotation references to the node or its
fields follow it silently. A slug that does not change gets a note instead.

`freshenSlug` follows the
[schema's slug rules](schema.md#slug-creation-and-freshening): it derives the
slug from the current title or name, including a title set earlier in the same
batch, or else from the first eight words of the node's first text field (as
the fixture's beat slugs were made). It keeps the longest run of whole words
fitting 64 characters, never truncates a word, and never appends
disambiguators. An unusable result, such as one starting with a digit, fails
with `invalid_slug` and the `derived` slug; the caller then chooses one with
`setSlug`.

Sibling slugs are checked on the batch's final state, so two `setSlug`
operations can swap names. A final duplicate fails with `collision`, the
conflicting address, the operation that caused it, and, for `freshenSlug`,
the `derived` slug. Over-limit addresses fail with `path_too_long`; with the
current schema no rename can reach the 240-character limit (the deepest
address is 224 characters with three 64-character slugs), so this is enforced
only by validation for now.

`annotate` creates the node `annotations/<slug>`. It accepts any text field
outside `annotations`, such as a title, scene text, beat text, or character
description, whether inline or in a file. Annotating an annotation's own
fields is rejected with `wrong_kind`. Its target is one of:

- **Whole field:** no target arguments.
- **Quote:** `find`, which must match exactly once.
- **Span:** `find` and `findEnd`. The span runs from the start of the `find`
  match to the end of the `findEnd` match. `find` must match exactly once,
  and `findEnd` exactly once after it.
- **Lines:** `lines: {from, to}`, from the start of line `from` to the end of
  line `to`, excluding its newline. The revision guarantees the numbers still
  refer to the text the caller read.

With `find`, `lines` instead limits where the quotes may match, as in
`replaceText`. The annotated range must be nonempty, and the slug must be
unique among annotations (`collision`) and valid (`invalid_slug`).

The new annotation records the target's `$id`, field path, and address; its
`range`; and its `source`: the whole field text when annotated, its
`sha256:` version, and the range within it. A body or source text that is
multiline or longer than 200 characters is stored by identity, as
`files/<shard>/<annotation $id>/body.md` or `.../source/text.txt`. The
result's notes give the line span, for example
`annotations/lane-reply covers line 12 of .../text`, and `read` on the text
field lists the annotation with its `lines` and a `quote` preview.
Annotations are resolved with `setField` on `annotations/<slug>/resolved` and
removed with `remove`. `setField` may change only an annotation's `body` and
`resolved`; `target`, `range`, `touched`, and `source` are maintained by the
API.

`replaceText`, `find`, and `findEnd` use [text matching](#text-matching), so a
quote typed with straight quotes or across a line break still matches.

`replaceText` keeps the original form of the words it does not change. Whole
words at the start and end that `find` and `replace` spell identically keep
the matched text's quotes, dashes, spacing, and line breaks; only the changed
middle is inserted as typed. Replacing `I didn't think it polite` with
`I didn't think it proper` keeps the scene's `’`, and replacing
`She and Jack blow kisses` with `She and Jack blow a kiss` keeps the line break
after `Jack`. Because only identical spellings count as unchanged, a
deliberate change of form, such as `--` to `—`, is applied. If the match
cannot be aligned with `find`, the replacement is inserted verbatim. `notes`
say when original text was kept, when inserted text uses straight quotes
where the matched text used curly ones, and when a line break inside the
changed part is lost.

`lines: {from, to}` limits matching, and so `expectedCount`, to matches lying
entirely within those lines (from the start of line `from` to the end of line
`to`). It selects among repeated phrases without quoting more context, such as
the one `sir.` on line 20 of six in a scene.

Every operation that changes text maps the affected annotations itself, through
that operation's own change set, using the
[annotation contract](schema.md#annotation-contract) as implemented in
[annotations.ts](annotations.ts), adapted from the
[CodeMirror exercise](../text-editing-annotations/README.md):

- Text inserted at an annotation's start or end stays outside it; text
  inserted strictly inside joins it and sets `touched`.
- Replacing part of the annotated text clips the annotation to the original
  text that survives and sets `touched`. Changes elsewhere shift it without
  touching it.
- Replacing all of the annotated text detaches it: `range` becomes null and
  `touched` true, even if the new text is identical. A detached annotation
  never reattaches by itself and is still listed on its field by `read`.

`replaceText` changes only the middle of each match that differs (see above),
so an annotation over a whole line survives a one-word change as touched,
while an annotation over exactly that word detaches. `setField` on a text
field and `retitle` replace the whole text and so detach every annotation on
that field; use `replaceText` to keep annotations attached. Annotations created
earlier in a batch are remapped by later operations in it. Each annotation's
`source` keeps the text it was created on. Results report each annotation an
edit affected as an `annotation` change with its effect and new line span.
Offset-based range edits are reserved for the browser editor, which already
tracks positions.

### `commit`

```ts
commit(args: { summary: string })
```

Stages every change to `project.json` and `files/` (including deletions) and
commits it as the spike's fixed author, then returns the new `revision`,
`commit`, `parent`, `summary`, and the physical `changedFiles` count. Other
files in the working tree are never committed. `summary` must be one nonblank
line of at most 200 characters. With nothing to commit, it returns
`commit: null` and a note. Commits wait for any pending edits.

### Deferred

`branch`, `switch`, and `merge` are added when the scenario reaches them.
isomorphic-git merges path by path, without rename detection. Because text is
[stored by identity](schema.md#physical-storage-by-identity), a move on one
branch and a text edit on the other touch different files and merge cleanly.
Concurrent structural edits still meet in `project.json`; its `mergeDriver`
option may allow a JSON-aware merge there.
Inline/external text migration and type-guide editing are added only when a
scenario needs them.

## Worked example

These calls use the core API with explicit revisions, as scripts do. Agent
tools omit `revision`.

Get the shape of Act I:

```ts
await project.outline({ address: 'script/acts/act-i', depth: 1, limit: 3 });
```

```json
{
  "revision": "r1",
  "node": { "address": "script/acts/act-i", "type": "act", "$id": "085472e8…", "depth": 0, "position": 1,
            "title": "Act I", "childCount": { "scenes": 10 }, "textChars": { "title": 5 } },
  "entries": [
    { "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage",
      "type": "scene", "depth": 1, "position": 1, "title": "I.1 - Cucumber Sandwiches and Marriage",
      "childCount": { "beats": 4 }, "textChars": { "title": 38, "text": 2131 } },
    { "address": "script/acts/act-i/scenes/i-2-the-cigarette-case-and-bunburying", "…": "…" },
    { "address": "script/acts/act-i/scenes/i-3-tea-with-lady-bracknell", "…": "…" }
  ],
  "truncation": { "truncated": true, "reason": "limit", "returned": 3, "total": 10, "next": "c1" }
}
```

Continue with `more`:

```ts
await project.more({ cursor: 'c1', limit: 7 });   // the next 7 scenes, same shape
```

Summarize a scene, then read part of its text:

```ts
const scene = 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage';
await project.read({ address: scene });
```

```json
{
  "revision": "r1",
  "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage",
  "$id": "25c96788…",
  "type": "scene",
  "position": 1,
  "fields": {
    "title": "I.1 - Cucumber Sandwiches and Marriage",
    "text": { "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text",
              "storage": "file", "format": "txt", "lineCount": 73,
              "preview": "Morning-room in Algernon’s flat in Half-Moon Street. The room is luxuriously and…" }
  },
  "children": {
    "beats": { "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/beats",
               "kind": "collection", "type": "beat", "count": 4 }
  }
}
```

```ts
await project.read({ address: `${scene}/text`, lines: { from: 8, to: 12 } });
```

```json
{
  "revision": "r1",
  "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text",
  "storage": "file",
  "format": "txt",
  "lineCount": 73,
  "lines": [
    [8, "ALGERNON."],
    [9, "Did you hear what I was playing, Lane?"],
    [10, ""],
    [11, "LANE."],
    [12, "I didn’t think it polite to listen, sir."]
  ],
  "truncation": { "truncated": true, "reason": "lines", "returned": 5, "total": 73, "next": "c2" }
}
```

Search Act I:

```ts
await project.search({ query: 'polite', scope: 'script/acts/act-i', limit: 20 });
```

```json
{
  "revision": "r1",
  "matches": [
    { "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text",
      "line": 12, "range": [331, 337],
      "before": "LANE.\nI didn’t think it ", "match": "polite", "after": " to listen, sir.\n" }
  ],
  "coverage": { "scope": "script/acts/act-i", "fields": 64 },
  "truncation": { "truncated": false, "returned": 1, "total": 1 }
}
```

The 64 fields are the act title, 10 scene titles and texts, and 43 beat texts.

Edit in one batch:

```ts
await project.edit({
  revision: 'r1',
  operations: [
    { op: 'replaceText', field: `${scene}/text`,
      find: 'I didn’t think it polite to listen, sir.',
      replace: 'I didn’t think it proper to listen, sir.' },
    { op: 'retitle', node: scene, title: 'I.1 - Cucumber Sandwiches' },
  ],
});
```

```json
{
  "revision": "r2",
  "changes": [
    { "kind": "fieldChanged", "$id": "25c96788…",
      "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/title",
      "from": "I.1 - Cucumber Sandwiches and Marriage", "to": "I.1 - Cucumber Sandwiches" },
    { "kind": "textEdited", "$id": "25c96788…",
      "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text",
      "diff": "@@ -10,5 +10,5 @@\n \n LANE.\n-I didn’t think it polite to listen, sir.\n+I didn’t think it proper to listen, sir.\n \n ALGERNON.",
      "words": [{ "line": 12, "before": "I didn’t think it ", "removed": "polite", "added": "proper", "after": " to listen, sir." }] }
  ],
  "notes": ["Operation 1: the title changed; the node's address (slug) is unchanged."],
  "files": {
    "written": ["project.json", "files/25/25c96788-3df6-4aa7-a532-ccc5064303e8/text.txt"]
  }
}
```

The title comes first because changes follow the schema's field order, not
the order of the operations. Once annotation remapping exists, the result also
reports affected annotations.

`@@ -10,5 +10,5 @@` is a unified-diff hunk header: the hunk covers five lines
starting at line 10, in both the old (`-`) and new (`+`) versions. Line 12 is
the change, surrounded by two context lines on each side.

A rejected edit changes nothing and lists candidates:

```ts
await project.edit({
  revision: 'r2',
  operations: [{ op: 'replaceText', field: `${scene}/text`, find: 'sir.', replace: 'sir!' }],
});
```

```json
{
  "error": {
    "code": "ambiguous_match",
    "message": "Expected 1 match of \"sir.\"; found 6.",
    "operation": 0,
    "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text",
    "found": 6,
    "candidates": [
      { "line": 12, "before": "I didn’t think it proper to listen, ", "match": "sir.", "after": "" },
      { "…": "…" }
    ],
    "truncation": { "truncated": true, "reason": "limit", "returned": 5, "total": 6, "next": "c2" },
    "hint": "Quote more surrounding text, limit the search with lines, or set expectedCount to replace every match."
  },
  "revision": "r2"
}
```

`lines` selects one of the six by its line number, from the candidates or a
read:

```ts
await project.edit({
  revision: 'r2',
  operations: [{ op: 'replaceText', field: `${scene}/text`, find: 'sir.', replace: 'sir!', lines: { from: 20, to: 20 } }],
});
```

```json
{
  "revision": "r3",
  "changes": [
    { "kind": "textEdited", "$id": "25c96788…",
      "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text",
      "diff": "@@ -18,5 +18,5 @@\n \n LANE.\n-Yes, sir.\n+Yes, sir!\n \n ALGERNON.",
      "words": [{ "line": 20, "before": "Yes, sir", "removed": ".", "added": "!", "after": "" }] }
  ],
  "files": { "written": ["files/25/25c96788-3df6-4aa7-a532-ccc5064303e8/text.txt"] }
}
```

Only the scene's text file was written, and there are no notes.

Review and commit. The agent checks the size of the pending work, then
details for one field:

```ts
await project.status();
await project.changes({ from: 'HEAD', scope: `${scene}/title` });
await project.commit({ summary: 'Tighten Lane’s reply; shorten the I.1 title.' });
```

```json
{ "revision": "r3", "head": { "commit": "0a3d779…", "summary": "Initialize canonical Earnest fixture", "time": "…" },
  "uncommitted": 2, "kinds": { "fieldChanged": 1, "textEdited": 1 },
  "hint": "Use changes from=HEAD for details." }
```

```json
{ "revision": "r3", "from": "HEAD (0a3d779…)", "to": "working",
  "scope": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/title",
  "changes": [
    { "kind": "fieldChanged", "$id": "25c96788…",
      "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/title",
      "from": "I.1 - Cucumber Sandwiches and Marriage", "to": "I.1 - Cucumber Sandwiches" }
  ],
  "truncation": { "truncated": false, "returned": 1, "total": 1 } }
```

```json
{ "revision": "r4", "commit": "eba14d2…", "parent": "0a3d779…",
  "summary": "Tighten Lane’s reply; shorten the I.1 title.", "changedFiles": 2 }
```

`changedFiles` counts physical files (`project.json` and the scene's
`text.txt`); `changes` and `status` report the logical view. The revision
advances because `HEAD` moved, even though no content changed.

Later, find the commits that changed the scene's text, then compare the
fixture's first commit with `HEAD` for that field:

```ts
await project.history({ address: `${scene}/text` });
await project.changes({ from: '0a3d779', to: 'HEAD', scope: `${scene}/text` });
```

```json
{ "revision": "r4", "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text",
  "commits": [
    { "commit": "eba14d2…", "parent": "0a3d779…", "summary": "Tighten Lane’s reply; shorten the I.1 title.",
      "author": "Authoring spike", "time": "…", "changes": 1 },
    { "commit": "0a3d779…", "parent": null, "summary": "Initialize canonical Earnest fixture",
      "author": "Authoring spike", "time": "1970-01-01T00:00:00.000Z", "initial": true }
  ],
  "truncation": { "truncated": false, "returned": 2, "total": 2 } }
```

```json
{ "revision": "r4", "from": "0a3d7793a8f1…", "to": "HEAD (eba14d2…)",
  "scope": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text",
  "changes": [
    { "kind": "textEdited", "$id": "25c96788…",
      "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text",
      "diff": "@@ -10,5 +10,5 @@\n \n LANE.\n-I didn’t think it polite to listen, sir.\n+I didn’t think it proper to listen, sir.\n \n ALGERNON.\n@@ -18,5 +18,5 @@\n \n LANE.\n-Yes, sir.\n+Yes, sir!\n \n ALGERNON.",
      "words": [
        { "line": 12, "before": "I didn’t think it ", "removed": "polite", "added": "proper", "after": " to listen, sir." },
        { "line": 20, "before": "Yes, sir", "removed": ".", "added": "!", "after": "" }
      ] }
  ],
  "truncation": { "truncated": false, "returned": 1, "total": 1 } }
```

`changes` in a filtered history counts changes in that scope: the commit also
retitled the scene, but only the text change is in `.../text`. The two
hunks stay separate because seven unchanged lines lie between them. The
[changes tour](eval/examples/changes-tour.txt) runs these steps, and a few
more, against a disposable workspace with the console.

Annotate a scene except its closing exchange. The agent checks the length,
reads the end, and annotates by line:

```ts
const scene5 = 'script/acts/act-i/scenes/i-5-an-engagement-overruled';
await project.read({ address: scene5 });                                        // text: lineCount 36
await project.read({ address: `${scene5}/text`, lines: { from: 26, to: 36 } });
// … [34, ""], [35, "GWENDOLEN."], [36, "Yes, mamma. [Goes out, looking back at Jack.]"]
await project.edit({ revision: 'r2', operations: [
  { op: 'annotate', field: `${scene5}/text`, slug: 'tighten-the-overruling',
    body: 'Tighten this exchange before Gwendolen leaves.', lines: { from: 1, to: 33 } },
] });
```

Plan a restructuring from one read. Addresses resolve against the base
revision, so the moved I.10 is still retitled by its original address, and a
new scene is filled through its label:

```ts
await project.edit({ revision: 'r3', operations: [
  { op: 'move', node: 'script/acts/act-i/scenes/i-9-packing-for-bunbury',
    through: 'script/acts/act-i/scenes/i-10-the-shirt-cuff-secret',
    toCollection: 'script/acts/act-ii/scenes', atStart: true },
  { op: 'retitle', node: 'script/acts/act-i/scenes/i-10-the-shirt-cuff-secret',
    title: 'II.0 - The Shirt-Cuff Secret' },
  { op: 'insert', collection: 'script/acts/act-i/scenes', label: '@dinner',
    after: 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage',
    value: { $slug: 'i-1a-after-dinner', title: 'I.1a - After Dinner', text: '', beats: [] } },
  { op: 'move', node: 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/beats/algernon-dismisses-lane-then-blames-the-lower-orders',
    toCollection: '@dinner/beats' },
] });
```

The returned `changes` report two scene moves, one beat move, a retitle, and
an added scene, with every moved node keeping its `$id`; only `project.json`
is written. The last note gives the label's result:
`@dinner is script/acts/act-i/scenes/i-1a-after-dinner ($id …)`. This
example runs as a test in [edit.test.ts](edit.test.ts).

## Open questions

- Whether matching needs further folding, such as accents.
- How search handles word variants and synonyms. Search is literal, and the
  [agent brief](eval/agent-brief.md) tells agents to search for the shortest
  form of a word (`muffin` also finds `muffins`); this covers regular
  inflection but not irregular forms (`lose`, `lost`) or synonyms (`NYC`,
  `New York`). The preferred next step, if a card needs it, is `query` as a
  list of alternatives, `string | string[]`: each string is matched as today,
  matches are merged in narrative order with overlaps dropped, and each match
  reports which query found it. It stays literal, keeps counts exact, needs no
  query syntax, and leaves `search` and `replaceText` sharing one matcher.
  Stemming (for example Snowball) is not planned for agent search: it
  conflates words (`universe` and `university`), which distorts counts and
  "every scene where" answers, and edits must stay literal, so search and
  edits would match differently. It may suit the author's search box, where a
  person reviews the results.
- Shorter node identities. A UUID costs about 21 `o200k_base` tokens, about
  as much as a full scene address. Serializing all writes through the API
  would allow sequential IDs; hierarchical IDs such as `a.b`, with `a`
  allocated per session and `b` locally, would keep client-side allocation.
  `outline` entries now omit `$id` unless `ids` is true.
- How type guides are stored and edited, including an explicit field-order
  list that survives alphabetical serialization. See
  [deferred type guides](plan.md#deferred-type-guides); `describe` currently
  reports the built-in schema.
- How to keep deep outlines cheap. Agents asked about beats sometimes outline
  every beat with its text (about 14k tokens) where scene `childCount`
  suffices ([variance run](eval/runs/2026-12-18-variance/results.md)); a
  sentence in the brief did not stop it. Omitting text from deep entries is
  not safe in general, since a text field need not be longer than the
  others. Candidates: a heuristic based on length, or notes in a type guide,
  written by the author or an agent, saying what an outline of that type
  should show.
