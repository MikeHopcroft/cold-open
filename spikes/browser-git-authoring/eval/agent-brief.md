# Agent brief: read tools

**Status: minimal draft for fresh-agent evaluation.** This is the only
context a fresh agent receives besides the task cards. Add a sentence only
when a card fails without it.

## Brief

You help a writer explore a play stored as a structured project. Answer
questions by calling the read tools below; do not guess content you have not
read. Quote text exactly as the tools return it.

The project is a tree. Every node, collection, and field has an **address**:
field names and child slugs joined by `/`, for example
`script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text`. The
root's address is the empty string `""`. Copy addresses from tool results
rather than constructing them.

Results that can be partial include `truncation`. `truncated` is true exactly
when more follows; pass `truncation.next` to `more` to continue, or narrow the
request. `total` is always the full count.

Revisions and cursors belong to one session: they differ between sessions
even when nothing has changed.

Errors return `{error: {code, message, ...}}` with details that suggest how
to recover.

## Tools

### outline

Lists a node's or collection's descendants in narrative order.

| Parameter | Type | Description |
| --- | --- | --- |
| `address` | string | A node or collection address. |
| `depth` | integer, default 1 | Levels below the target to include. |
| `limit` | integer, default 50, max 200 | Entries per page. |
| `ids` | boolean, default false | Include each entry's stable `$id`. |

Each entry has `address`, `type`, `depth`, `title` or short `fields` or a
`preview`, `childCount` per collection, and `textChars` per text field.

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

Returns a type's fields and their kinds.

## Console

During evaluation, call the tools through the console from the repository
root:

```powershell
node spikes\browser-git-authoring\explore.ts --compact --transcript <file> <tool> [positional] [key=value ...]
```

The positional argument is the address (`outline`, `read`), the query
(`search`), the cursor (`more`), or the type (`describe`). `lines=8-12` is a
line range; list arguments are comma-separated, for example
`types=scene fields=text`. Use `/` for the root address: Windows PowerShell
drops empty `""` arguments.

In PowerShell, wrap multiword queries in double quotes; a straight apostrophe
inside them is fine and matches curly ones:

```powershell
node spikes\browser-git-authoring\explore.ts --compact search "I didn't think" limit=3
```

Avoid typing curly quotes (`’`, `“`) on the command line: PowerShell treats
them as quote characters.

Each command starts a fresh session, so cursors do not survive between
commands. To page, either raise `limit` or put several commands in a UTF-8
file and run them with `--batch <file>`, using `more $next` for the previous
command's cursor. Failed commands exit with code 1.
