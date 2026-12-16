# Exploration and editing API

**Status: draft contract, not implemented.** This defines the API for
[stage 3 of the plan](plan.md#3-implement-a-small-exploration-and-editing-api).
Scripted scenarios and the eventual Azure agent tools call the same functions.
Implement each tool and operation only when a scenario needs it; the examples
use real [fixture](fixture/project.json) addresses, text, and counts for scene
I.1; IDs are shortened, and revision tokens, cursors, commit IDs, and search
coverage counts are illustrative.

## Design goals

The API is shaped for an agent working through tool calls:

- A small number of broad tools whose results contain what the next step needs.
- Flat, unambiguous arguments and one fixed response shape per call form.
- Explicit truncation; output is never silently shortened.
- Edits that quote expected text rather than compute offsets.
- Atomic edit batches that report exactly what they changed.
- Errors that identify the problem and how to recover.

## Addresses and identity

Tools take logical addresses as defined in the
[schema contract](schema.md#logical-addresses-and-file-references), for example
`script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage`. Addresses are
readable and never include file extensions. Every returned node also includes
its `$id`, so callers can follow a node after it is moved or its slug changes.
Tools do not accept `$id` in place of an address.

## Revisions

Every read and edit result includes a `revision`: an opaque token identifying
the working-copy content it describes. Callers must pass back tokens they
received and must not parse or construct them.

- `edit` requires the caller's current `revision` and rejects stale values with
  `stale_revision`, returning the current token.
- Each successful `edit` returns a new revision. `commit` records the current
  revision and does not change content.
- Reads accept an optional `revision`, a commit ID, or `HEAD` to read history.
  Without it they read the current working copy.
- Continuation cursors are bound to the revision that produced them.

## Truncation

Any result that can be partial includes a `truncation` object, even when it is
complete:

```ts
interface Truncation {
  truncated: boolean;
  reason?: 'limit' | 'depth' | 'lines' | 'chars';
  returned: number;   // items or lines included
  total: number;      // exact total available
  next?: string;      // cursor continuing from where this result stopped
}
```

- `total` is exact, so the caller can choose between paging and narrowing.
- Passing `next` back as `cursor` continues the same query. A cursor from an
  earlier revision is rejected with `stale_revision`, never mixed with new data.
- Text is truncated only at line boundaries.
- In `outline`, a node at the depth limit keeps its `childCount`.

## Errors

Failed calls make no changes and return:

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
| `stale_revision` | The supplied revision or cursor is not current. |
| `not_found` | No node or field at `address`. |
| `invalid_address` | The address violates the schema's syntax rules. |
| `no_match` | `find` text was not found. |
| `ambiguous_match` | Match count differs from `expectedCount`; includes `found` and `candidates` with their own `truncation`. |
| `collision` | The final state would contain a duplicate slug; includes the conflicting address. |
| `path_too_long` | A logical or physical path exceeds a limit; includes `path`, `length`, and `limit`. |
| `schema_violation` | The result would not match the schema; includes the field and rule. |
| `invalid_argument` | Arguments are malformed or inconsistent, for example `lines` without `field`. |
| `unsupported` | The tool or operation is not implemented yet. |

## Understanding structure

### `outline`

```ts
outline(args: { address: string; depth?: number; limit?: number;
                cursor?: string; revision?: string })
```

Returns the node at `address` and its children in narrative order, to `depth`
levels (default 1). Each entry has `address`, `type`, `title`, `$id`,
`childCount` per collection, and `textChars` for its text fields.

### `read`

```ts
read(args: { address: string; field?: string;
             lines?: { from: number; to: number }; revision?: string })
```

Without `field`, returns a node summary: short fields whole, each text field
as `{format, lineCount, preview}`, and child counts. With `field`, returns that
text field as 1-based numbered lines with `truncation`. Long fields return a
default number of lines when `lines` is omitted. `lines` requires `field`.

### `search`

```ts
search(args: { query: string; scope?: string; limit?: number;
               cursor?: string; revision?: string })
```

Case-sensitive literal search within `scope` (default: whole project). Each
match has `address`, `field`, `line`, `range` (half-open UTF-16 offsets within
the field), and `context`. `coverage` lists what was searched, so an empty
result is reliable.

### `describe`

```ts
describe(args: { type?: string })
```

Returns allowed fields, child collections, text formats, slug rules, and path
limits for a node type, or a list of types without `type`.

## Understanding changes

### `changes`

```ts
changes(args: { from: string; to?: string; scope?: string;
                limit?: number; cursor?: string })
```

Compares two snapshots (commit IDs, `HEAD`, or `working`; `to` defaults to
`working`) by matching nodes on `$id`, so moves and renames are reported as
such rather than as deletions and additions. Git snapshots remain the
authority; no operation log is involved.

| `kind` | Details |
| --- | --- |
| `added` / `removed` | `address`, `type`, `title` |
| `moved` | `from` and `to` addresses |
| `reordered` | Collection address and new position |
| `slugChanged` | `from` and `to` addresses |
| `fieldChanged` | `field`, `from`, `to` |
| `textEdited` | `field` and a unified `diff` |
| `annotation` | `effect`: `remapped`, `touched`, or `detached` |

### `status`

```ts
status()
```

Equivalent to `changes({ from: 'HEAD' })`, plus the current revision.

### `history`

```ts
history(args: { address?: string; limit?: number; cursor?: string })
```

Returns commits newest first with `commit`, `parent`, `summary`, and time.
With `address`, only commits that changed that node.

## Making changes

### `edit`

```ts
edit(args: { revision: string; operations: Operation[]; dryRun?: boolean })
```

Applies all operations or none. The batch is validated against its complete
final state, so swaps succeed and collisions are reported before anything is
written. Returns the new `revision`, the `changes` for the batch, annotation
effects, and `notes`. With `dryRun`, returns the same result, including the
physical files that would move, without writing.

| Operation | Arguments |
| --- | --- |
| `replaceText` | `address`, `field`, `find`, `replace`, `expectedCount` (default 1) |
| `setField` | `address`, `field`, `value` |
| `insert` | `collection`, `after?` (slug; omit for first), `node` |
| `move` | `address`, `toCollection`, `after?` |
| `retitle` | `address`, `title`; the slug is unchanged |
| `freshenSlug` | `address`; derives the slug from the current title |
| `setSlug` | `address`, `slug` |
| `remove` | `address` |
| `annotate` | `slug`, `address`, `field`, `find`, `body` |
| `removeAnnotation` | `address` |

`replaceText` and `annotate` require exactly `expectedCount` matches of `find`
in that field. Offset-based range edits are reserved for the browser editor,
which already tracks positions; they use the shared text-change model from the
[CodeMirror exercise](../text-editing-annotations/README.md).

### `commit`

```ts
commit(args: { summary: string })
```

Commits the working copy and returns `commit`, `parent`, `revision`, and the
physical `changedFiles` count.

### Deferred

`branch`, `switch`, and `merge` are added when the scenario reaches them.
Inline/external text migration is added only if a scenario needs it.

## Worked example

Get the shape of Act I:

```ts
await project.outline({ address: 'script/acts/act-i', depth: 1, limit: 3 });
```

```json
{
  "revision": "r1",
  "node": { "address": "script/acts/act-i", "type": "act", "title": "Act I", "$id": "085472e8…" },
  "children": [
    { "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage",
      "type": "scene", "title": "I.1 - Cucumber Sandwiches and Marriage",
      "$id": "25c96788…", "childCount": { "beats": 4 }, "textChars": { "text": 2131 } },
    { "address": "script/acts/act-i/scenes/i-2-the-cigarette-case-and-bunburying", "…": "…" },
    { "address": "script/acts/act-i/scenes/i-3-tea-with-lady-bracknell", "…": "…" }
  ],
  "truncation": { "truncated": true, "reason": "limit", "returned": 3, "total": 10, "next": "c1" }
}
```

Summarize a scene, then read part of its text:

```ts
const scene = 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage';
await project.read({ address: scene });
```

```json
{
  "revision": "r1",
  "$id": "25c96788…",
  "type": "scene",
  "fields": { "title": "I.1 - Cucumber Sandwiches and Marriage" },
  "text": { "text": { "format": "txt", "lineCount": 73, "preview": "Morning-room in Algernon’s flat…" } },
  "children": { "beats": 4 }
}
```

```ts
await project.read({ address: scene, field: 'text', lines: { from: 8, to: 12 } });
```

```json
{
  "revision": "r1",
  "format": "txt",
  "lines": [
    [8, "ALGERNON."],
    [9, "Did you hear what I was playing, Lane?"],
    [10, ""],
    [11, "LANE."],
    [12, "I didn’t think it polite to listen, sir."]
  ],
  "truncation": { "truncated": true, "reason": "lines", "returned": 5, "total": 73 }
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
    { "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage",
      "field": "text", "line": 12, "range": [331, 337],
      "context": "I didn’t think it ‹polite› to listen, sir." }
  ],
  "coverage": { "scope": "script/acts/act-i", "fields": 41 },
  "truncation": { "truncated": false, "returned": 1, "total": 1 }
}
```

Edit in one batch:

```ts
await project.edit({
  revision: 'r1',
  operations: [
    { op: 'replaceText', address: scene, field: 'text',
      find: 'I didn’t think it polite to listen, sir.',
      replace: 'I didn’t think it proper to listen, sir.' },
    { op: 'retitle', address: scene, title: 'I.1 - Cucumber Sandwiches' },
  ],
});
```

```json
{
  "revision": "r2",
  "changes": [
    { "kind": "textEdited", "$id": "25c96788…", "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage",
      "field": "text",
      "diff": "@@ -12 +12 @@\n-I didn’t think it polite to listen, sir.\n+I didn’t think it proper to listen, sir." },
    { "kind": "fieldChanged", "$id": "25c96788…", "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage",
      "field": "title", "from": "I.1 - Cucumber Sandwiches and Marriage", "to": "I.1 - Cucumber Sandwiches" }
  ],
  "annotations": [],
  "notes": ["Slug unchanged after retitle; use freshenSlug to change the address."]
}
```

A rejected edit changes nothing and lists candidates:

```ts
await project.edit({
  revision: 'r2',
  operations: [{ op: 'replaceText', address: scene, field: 'text', find: 'sir.', replace: 'sir!' }],
});
```

```json
{
  "error": {
    "code": "ambiguous_match",
    "message": "Expected 1 match of \"sir.\"; found 6.",
    "operation": 0,
    "address": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage",
    "found": 6,
    "candidates": [
      { "line": 12, "context": "I didn’t think it proper to listen, ‹sir.›" },
      { "…": "…" }
    ],
    "truncation": { "truncated": true, "reason": "limit", "returned": 5, "total": 6, "next": "c2" },
    "hint": "Quote more surrounding text, or set expectedCount to replace every match."
  },
  "revision": "r2"
}
```

Review and commit:

```ts
await project.status();   // same change shape as the edit result
await project.commit({ summary: 'Tighten Lane’s reply; shorten the I.1 title.' });
```

```json
{ "commit": "9b41c0e…", "parent": "e3f07a2…", "revision": "r2", "changedFiles": 2 }
```

`changedFiles` counts physical files (`project.json` and the scene's
`text.txt`); `changes` and `status` report the logical view.

## Open questions

- Default line limit for `read` and default `limit` for list results.
- Whether `search` needs case-insensitive or whole-word options.
- How `edit` reports annotation effects for operations that detach anchors.
- Whether `outline` should report beat text length or a short preview.
