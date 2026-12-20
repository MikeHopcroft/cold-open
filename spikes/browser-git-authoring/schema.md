# Canonical fixture format, version 2

**Stage 1 contract for this spike, not the application schema.** The TypeScript
shapes are in [schema.ts](schema.ts); the complete initial project is
[fixture/project.json](fixture/project.json). The spike later implemented
an editing API over this format and is now frozen; see [findings](findings.md).

**Version 2** changes only the physical layout: external text is stored by
owning node identity rather than by logical path; see
[physical storage](#physical-storage-by-identity). Content, identities,
logical addresses, and `$file` values are unchanged from version 1.

## Nodes and ordered collections

The root has `$format: "browser-git-authoring/2"` and one inline `script`.
Every node has an immutable `$id`, serialized as a lowercase, hyphenated UUIDv4.
Retain the existing mockup identities rather than assigning new ones.

Collections are ordered arrays of nodes, not dictionaries plus order lists.
Every member has a `$slug` unique within that array. Array order is the sole
narrative order; neither filenames, UUIDs, nor embedded title numbers define it.
The root and singular `script` node do not need slugs: their addresses are
already determined by their field locations.

```json
{
  "$id": "085472e8-67ed-4536-ac3b-0ceccb3a68f0",
  "$slug": "act-i",
  "title": "Act I",
  "scenes": [
    {
      "$id": "25c96788-3df6-4aa7-a532-ccc5064303e8",
      "$slug": "i-1-cucumber-sandwiches-and-marriage",
      "title": "I.1 - Cucumber Sandwiches and Marriage",
      "beats": [],
      "text": {
        "$file": "text.txt"
      }
    }
  ]
}
```

The example omits the real scene's beats for brevity; the fixture retains them.
Character names, titles, and other text fields may be inline strings or text
file references. The initial fixture externalizes only the 31 scene `text`
fields as `text.txt`. All 137 beats remain inline objects with `$id`, `$slug`, and `text`.
Descriptions, title strings, and beat text are unchanged.

The fixture keeps `transcript` and `fragments` empty. Their populated schemas,
including conversation-file externalization, are deferred until the turn
scenario needs them. Do not overload the logical `$ref` syntax below to load
an external JSON document. `annotations` has a defined shape but is empty in
the initial fixture.

## Logical addresses and file references

The root address is the empty string. A singular object field appends its field
name; an array appends its field name and the selected child's `$slug`.
An individual text field appends its field name. For example:

```text
script
script/acts/act-i
script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage
script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/beats/algernon-prizes-the-expression-of-his-piano-playing
script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text
```

An inline field still has a logical address, but no physical file.
`{"$file": "..."}` is a text value, not a node, and has exactly that one key.
Its value is the owning field name followed by `.txt` or `.md`; no directory
components or other extensions are allowed.

### Physical storage by identity

External text is stored by identity, not by logical address:

```text
files/<shard>/<owner $id>/<field path>.<txt|md>
```

These are storage paths only. Logical addresses are unaffected, and the API
never exposes physical paths. The folder is named for the `$file` references
it stores.

The owner is the nearest node containing the field, and the field path is the
field's address relative to that node. A node can have several text fields:
a scene has `title` and `text`, a script has `title`, `subtitle`, and `author`,
and an annotation has `body` and `source.text`. Any of them may be external,
so the path needs the field as well as the `$id`. Owned inline records that are
not nodes, such as an annotation's `source`, add steps to the field path.

`<shard>` is the first two hex characters of the owner's `$id`, giving 256
folders, as Git does for its object store. The characters at the start of a
UUIDv4 are random, so shards stay balanced. Sharding keeps the tree objects
that each commit rewrites small: changing one file rewrites the trees on its
path, and a flat folder of 10,000 owners would rewrite a tree of about 600 KB
per commit. The inner folder keeps the full `$id`, so paths remain searchable
by identity. A switch to time-ordered UUIDv7 would need shards taken from its
random trailing characters instead.

| Logical field address | `$file` | Physical path |
| --- | --- | --- |
| `script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text` | `text.txt` | `files/25/25c96788-3df6-4aa7-a532-ccc5064303e8/text.txt` |
| `script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/notes` | `notes.md` | `files/25/25c96788-3df6-4aa7-a532-ccc5064303e8/notes.md` |
| `treatment` | `treatment.md` | `files/<shard>/<root $id>/treatment.md` |
| `annotations/check-name/source/text` | `text.txt` | `files/<shard>/<annotation $id>/source/text.txt` |

Moving, reordering, or renaming nodes and freshening slugs change only
`project.json`; text files stay in place. Removing a node removes its text
folder and those of its descendants, and an empty shard folder with them.
Copies receive new identities and therefore new folders.

This layout replaced the original slug-path layout before any editing API was
built, for these reasons:

- isomorphic-git merges path by path without rename detection, so a move on one
  branch would conflict with a text edit on another.
- Structural operations no longer need multi-file renames, temporary paths, or
  recovery for partially completed renames.
- Physical paths no longer grow with hierarchy depth or slug length.

The cost is that raw Git output names files by identity. The API's `changes`
reports logical addresses, and a planned diff filter maps identity paths in
`git diff` output to addresses. GUI diff tools and hosted file browsing remain
opaque.

Use `.txt` for plain text and `.md` for Markdown. Markdown is the default for
newly authored prose, notes, and conversation bodies when Markdown rendering
is intended. The existing Earnest source remains plain text: renaming its
files does not convert the play to Markdown. The extension records format;
hydration returns the exact text rather than rendering or rewriting it.

Logical addresses do not include extensions and remain unchanged when text
is externalized, inlined, or its format changes.
Only one field owns a given external file; file references do not alias text.
Inline and external fields on the same object cannot share the same field name.

Allow only lowercase ASCII field/address segments and slugs matching
`[a-z][a-z0-9]*(?:-[a-z0-9]+)*`, with a maximum of 64 characters per segment.
Reject empty segments, leading/trailing separators, `.`, `..`, backslashes,
absolute paths, and URL or percent-escape interpretations. This deliberately
uses a restricted address alphabet rather than adding an escaping convention.
Physical text filenames append the allowed extension to that valid field
segment; the dot is not part of a logical address segment. References such
as `./text.txt`, `../text.txt`, or `other/text.txt` are rejected, not normalized.

Reserve case-insensitive Windows device names (`con`, `prn`, `aux`, `nul`,
`com0` through `com9`, and `lpt0` through `lpt9`) and the segments `project`
and `project-json`. Field names appear in physical filenames, so the device
names must be rejected there; slugs keep the same rule so that one rule covers
every segment. The root `project.json`, the `files` storage folder, `.git`, and
future service-owned metadata are not author-addressable content. Schema
metadata keys beginning with `$` are not logical address steps.

Reject duplicate sibling slugs. Within one owner's text folder, a file cannot
also be a directory or an ancestor of another file; unique field names make
this hold by construction, and validation still checks it.

### Path-length limits for the API

The editing API must enforce these limits before writing:

- Each logical field/address segment or slug is at most 64 ASCII characters.
- Each complete project-relative logical address is at most 240 characters.
  Count all field names, slugs, and separators. Do not count a leading
  separator or terminating null. These limits keep addresses readable and
  bounded; they no longer constrain physical paths.
- Physical paths have a fixed shape that does not depend on slugs or
  hierarchy depth. Validate the workspace root plus the longest physical path
  against the filesystem adapter's host/API limits, including component
  limits, when a workspace is opened and when a new field path is introduced.
  Workspace-root Unicode may require byte or UTF-16-unit counting appropriate
  to the host.
- Creation, moves, and slug freshening must preflight the final logical
  address of every affected descendant, because moving a subtree deeper
  lengthens its descendants' addresses. No temporary paths are involved.
- Reject over-limit operations with the offending address or path, measured
  length, applicable limit, and guidance to shorten a slug or workspace root.
  Do not silently truncate or change identity.

These are API requirements for stage 3, not an implemented general validator.
Filesystem failures must still surface explicitly even after preflight.

### Slug creation and freshening

For initial suggestions, normalize the source title/name/text with Unicode
NFKD, remove combining marks, lowercase, replace each run outside `a-z0-9`
with `-`, and trim separators. Take the longest sequence of complete words
fitting 64 characters; reject a first word that cannot fit. A result that
does not start with a letter, is reserved, is empty, or collides is an explicit
error requiring a supplied alternative. Do not append position indexes or
silently disambiguate.

The one-time fixture conversion uses titles/names for acts, scenes, and
characters, and the first eight words of each beat for concise beat slugs.
All initial suggestions satisfy the rules without collision overrides.
This editorial choice is not a requirement for every future beat.

Persist slugs. Changing text or title does not regenerate them. Explicit
freshening proposes a new slug using the same rules and plans all affected
addresses/references. Moves and renames preserve UUIDs; copies get new UUIDs.
Swaps validate the final namespace; no files move.
No naming, rename, or migration API is implemented in stage 1.

## Logical references

References identify their node independently of its current address. They do
not externalize, hydrate, or recursively embed that node.

```json
{
  "$ref": {
    "nodeId": "25c96788-3df6-4aa7-a532-ccc5064303e8",
    "field": "text",
    "path": "script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text"
  }
}
```

For a node reference, omit `field` and let `path` address the node. For a text
reference, `field` names one directly owned text field and `path` includes that
field. The readable path must agree with the identity and field; it is not an
alternative target if the UUID lookup fails. A stale combination is an error
unless it is explicitly retained as detached annotation evidence.

The API will update paths during known moves and renames. Resolve historical
references in their historical project snapshot, not against today's tree.
Reference resolution and migration behavior are contracts for later stages.

## Annotation contract

Adapt the proven
[CodeMirror experiment](../text-editing-annotations/README.md#annotation-policy)
and [text types](../text-editing-annotations/text.ts), not its Dolt adapter.
The stored annotation adds node metadata and an explicit text-field target:

```text
$id, $slug
target: logical text reference
body: inline string or external text
resolved: boolean
range: { from, to } | null
touched: boolean
source: { version, text, from, to }
```

- Store LF-normalized, well-formed Unicode. Do not trim whitespace or apply
  Unicode normalization to manuscript text.
- Ranges are nonempty, half-open UTF-16 code-unit offsets into the normalized
  text. Reject offsets splitting surrogate pairs; do not treat code units as
  grapheme clusters.
- Retain the full normalized source text and original source range. Its
  `version` is `sha256:` followed by the lowercase SHA-256 hex of its UTF-8
  bytes, not a commit ID or logical document identity.
- The source version documents what was seen. Future edit requests must also
  check the workspace revision to reject stale requests, even if text bytes
  have since returned to an earlier value.
- Boundary insertions stay outside; strictly interior insertions join the
  anchor. Partial replacement clips to surviving original text and sets
  `touched`. Full replacement of original anchored characters detaches it,
  even when replacement text is identical.
- A detached annotation has `range: null` and `touched: true`. It retains the
  target identity and last known path as evidence; target deletion also
  detaches. Reusing the old path for a different node must not retarget it.
- Targets are text fields outside the `annotations` collection; annotations
  do not annotate other annotations.
- `resolved`, `touched`, text staleness, and attachment are separate facts.
  Staleness can be derived by comparing source and current text hashes.
- Known edits use deterministic change mapping. Detached annotations never
  relocate automatically to another equal phrase. Unknown merge mappings
  require explicit review or detachment, not guessed attachment.
- Local undo restores annotation state as well as text, under a fresh
  concurrency revision. It is not a Git history rewind.

An annotation is itself a named node in the ordered `annotations` array.
Its `body` can use `{"$file": "body.md"}`, stored at
`files/<shard>/<annotation $id>/body.md`, and `source.text` can use
`{"$file": "text.txt"}`, stored at
`files/<shard>/<annotation $id>/source/text.txt`.
These source records are inline owned data, not separate nodes.
Removing resolved/obsolete annotations is allowed; commits retain old versions.
Mapping through edits is implemented in
[annotations.ts](annotations.ts), adapted from the CodeMirror experiment.

## Serialization and fixture evidence

Serialize UTF-8 JSON with two-space indentation, LF newlines, and a final
newline. Write reserved node metadata first (`$format` on the root, `$id`,
then `$slug` on collection members); sort ordinary object fields
lexicographically. Do not sort arrays. Text files preserve the original field
bytes, including whether the field has a final newline.

Use [serialize.ts](serialize.ts) for canonical project JSON. It applies the
ordering above and standard `JSON.stringify` escaping/indentation, then collapses
only single-property file-reference objects with valid field-based filenames
to `{ "$file": "text.txt" }` (or `.md`). The pass matches actual multiline JSON
objects, not escaped string contents. Other objects remain multiline.
Schema-aware ordinary-field ordering is not adopted in this stage.

Run the focused checks from the repository root:

```powershell
node --test spikes\browser-git-authoring\fixture.test.ts
```

The checks cover the typed shape, complete source reconstruction, unchanged
UUID ownership, sibling slug uniqueness, canonical serialization, namespace
integrity, exact owned text files, identity-keyed filename resolution and
rejection, and LF/Unicode constraints. They do not
establish runtime validation of arbitrary projects, edit/recovery semantics,
Git storage performance, or browser behavior.

### Option to consider: schema-aware field ordering

**Not adopted for storage.** The draft [API](api.md#presentation-order)
instead applies this order when presenting fields, keeping storage
alphabetical so that ordering changes never cause file diffs or merge
conflicts. The rest of this section records the storage option.

The current serializer keeps node metadata
first and sorts ordinary fields lexicographically. An alternative is to keep
metadata first but order ordinary fields explicitly for each schema type:

| Type | Candidate ordinary-field order |
| --- | --- |
| Project | `treatment`, `script`, `transcript`, `fragments`, `annotations` |
| Script | `title`, `subtitle`, `author`, `characters`, `acts` |
| Act | `title`, `scenes` |
| Scene | `title`, `text`, `beats` |
| Beat | `text` |
| Character | `name`, `description` |
| Annotation | `target`, `body`, `resolved`, `range`, `touched`, `source` (`version`, `text`, `from`, `to`) |

The rationale is to introduce a node before presenting its children. With
alphabetical ordering, a scene's `beats` precede its `title`, and a script's
`acts` precede its identifying fields. Putting titles/names and descriptive
content first would make manual inspection and bounded agent excerpts easier
to follow without loading the complete subtree. The result would still be
deterministic; deterministic ordering does not require alphabetical ordering.

If adopted, the serializer would traverse using schema context: `script` is a
Script, its `acts` contain Acts, and their `scenes` contain Scenes. It would
not infer types from coincidentally present field names. Missing optional
fields would be omitted, and any additional schema-permitted fields without
an explicit position would follow alphabetically. This fallback would not
permit otherwise invalid fields. The annotation and owned-record orders above
are the API's presentation choice, recorded in [project.ts](project.ts).

Array order, identities, logical addresses, text content, and compact `$file`
formatting would remain unchanged. JSON object order would be a serialization
convention, not application semantics. The tradeoffs are maintaining ordering
rules as the schema evolves and a one-time field-reordering diff in existing
files. Adoption should update canonical-format tests with representative
nested nodes and optional fields; no fixture reordering is needed merely to
record this option.
