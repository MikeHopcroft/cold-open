# Browser-local Git authoring

**Status: frozen.** The spike has answered most of its questions; its
[findings](findings.md) record what it established, what holds only in Node,
and what remains unproven. Stages 1-3 are complete, stage 4 steps 1-9 run as
a checked scenario, and much of stage 6 (an agent loop against a live Azure
AI Foundry model deployment) is done. Branch and merge (stage 4 step 10),
stage 5 measurements, and everything in a browser were not attempted. These
choices are a spike baseline, not an adopted architecture.

The [progressive exploration plan](plan.md) started with Node, isomorphic-git,
and a real temporary filesystem before Azure agent or browser integration.
It draws on the completed CodeMirror text-editing and annotation exercise.
The [exploration and editing API](api.md) defines the tools.

## Stage 1 artifacts and validation

- [Schema contract](schema.md) and [TypeScript shapes](schema.ts).
- [Canonical serializer](serialize.ts), including compact file references.
- [Canonical project](fixture/project.json): ordered arrays with `$id` and
  `$slug`, preserving the existing mockup's UUIDs.
- [Fixture checks](fixture.test.ts): lossless source reconstruction, reference
  and identity checks, canonical formatting, and TypeScript shape validation.

Run from the repository root with its existing Node/TypeScript tooling:

```powershell
npm run typecheck:browser-git-authoring
node --test spikes\browser-git-authoring\fixture.test.ts
```

The [local TypeScript configuration](tsconfig.json) extends the root strict
Node configuration and includes this spike's TypeScript files, so editor
diagnostics and the type-check command share the same settings. Type-checking
does not execute tests, create repositories, or invoke cleanup.

Six focused checks pass. The fixture contains 52,374 bytes of structural
JSON and 31 scene text files, with 182 preserved node identities, 31 scenes,
and 137 unchanged beats. All manuscript content and ordering reconstruct
exactly to the original Earnest project. Source assets and mockups are unchanged,
and no nested Git repository or additional dependencies were created.

The annotation contract draws on the previous CodeMirror experiment; no new
annotation mapper is implemented or validated here. Populated conversation and
fragment schemas, external conversation storage, and runtime validation of
arbitrary edited projects remain deferred.

## Stage 2: disposable disk and memory repositories

- [Workspace implementation and cleanup](workspace.ts).
- [Repository creation command](create-repository.ts).
- [Repository and cleanup tests](workspace.test.ts).

Cleanup was reviewed and execution approved. Strict TypeScript checking and
all six workspace tests pass on Windows. The same repository scenario passes
against native Node `fs` and memfs: exact fixture bytes, 32 tracked files, a
reproducible initial commit, clean status, independent workspaces, and cleanup.
The memory test also verifies that its temporary parent never exists on disk.
The rejection tests cover invalid roots, fabricated/copied handles, changed or
missing markers, and directory links whose targets must remain untouched.
macOS and Linux runtime behavior has not been verified.

The implementation allocates a unique directory with `mkdtemp` under the
canonical OS temporary directory, outside ColdOpen. A private ownership marker
lives beside `repo`, not inside the repository or its commits. The canonical
fixture is copied into `repo`, initialized and committed through isomorphic-git,
using a fixed synthetic identity and timestamp. No Git CLI, clone, network
access, or user/global Git configuration changes are involved.

The creation-only command retains the workspace and prints its exact paths and
initial commit ID; it never invokes cleanup:

```powershell
node spikes\browser-git-authoring\create-repository.ts
```

For an entirely disposable working repository with no disk writes, use:

```powershell
node spikes\browser-git-authoring\create-repository.ts --memory
```

This command uses a fresh memfs volume, prints virtual paths and the initial
commit ID, and discards the volume on process exit. It still reads the source
fixture from disk. The memory CLI has also been smoke-tested.

Run both fixture and workspace checks with:

```powershell
node --test spikes\browser-git-authoring\fixture.test.ts spikes\browser-git-authoring\workspace.test.ts
```

`createFixtureRepository({ fs, temporaryRoot })` accepts an injected filesystem
and an existing absolute temporary parent in that filesystem. Defaults are
native Node `fs` and the OS temporary directory; no global filesystem is patched.
For memfs, create the virtual parent first. The fixture is always read from the
canonical disk source. Cleanup records the selected backend privately with the
owned handle; callers cannot choose a different backend at cleanup time.
Blank/relative roots and roots inside ColdOpen are rejected before allocation.
Both backends use the same allocation, copy, Git, and cleanup code.

### Cleanup review checklist

The goal is to stop accidental deletion of an arbitrary folder through a typo,
an unset variable, an empty path segment, or a bug; it is not a defense against
a hostile concurrent process.

`cleanupWorkspace` accepts only the original frozen handle registered by this
module in the current process, not a path or a reconstructed object. Before any
deletion it requires an absolute, normalized path exactly one level under the
temporary directory recorded at creation, a name with the allocation prefix
plus a random suffix, exclusion of ColdOpen and its ancestors, and a matching
random ownership token. It then inspects the whole tree and rejects
symlinks/junctions or special files, including inside `.git`, before removing
anything.

Deletion is a bottom-up walk of individual `unlink` and empty-directory `rmdir`
calls: no recursive `rm`, force flag, wildcard, or deletion of the
temporary-directory root. The ownership marker is removed last, immediately
before the allocation directory. Failures before marker removal can be retried
with the same handle. If the final directory removal fails after marker removal,
automatic retry is not supported. A failure surfaces explicitly and can leave a
partially removed workspace; cleanup is not transactional.

Creation failures retain their allocation and report its path without attempting
automatic cleanup. Tests report allocated paths and clean up only after their
assertions succeed. The link test also contains an explicit test-fixture
removal and should be included in the review.

Checks and subsequent filesystem operations are not atomic, and directory
identity is not re-verified during deletion. Stop all workspace writers first.
Retained workspaces cannot be automatically reclaimed after their process exits:
the in-memory capability is intentionally not recoverable from a printed path
or marker alone. Cross-session reclamation would need a separate reviewed design.

Native Node `fs` and memfs are supported through a small structural interface for
the operations used here, not a general filesystem framework. memfs normalizes
Windows input paths to POSIX-style realpaths; the allocation code converts those
back to host path syntax before applying the same boundary checks.
Memory results do not establish disk durability, browser quota handling, or crash
recovery. Retained disk repositories still require manual removal after process
exit; cross-session reclamation remains out of scope.

## Progress log

Stage 3 (the exploration and editing API), then stage 4 steps 1-9 and the
agent work, in the order they were done. Earlier entries describe the state
at the time; later entries supersede them (for example, annotated text was
first refused and later remapped).

The [API contract](api.md) and the
[plan's prerequisites and build order](plan.md#3-implement-a-small-exploration-and-editing-api)
define stage 3.

- **Done:** the fixture uses [identity-keyed storage](schema.md#physical-storage-by-identity)
  (`$format` `browser-git-authoring/2`). The 31 scene text files moved from
  logical paths to `files/<shard>/<scene $id>/text.txt`, across 30 shard
  folders, with content and identities unchanged. Fixture and workspace tests
  pass.
- **Done:** [project model and validator](project.ts), with
  [focused tests](project.test.ts):
  - A schema description of node types and fields. Its field order is the
    API's presentation order.
  - Loading from native or memory filesystems. Unexpected top-level
    entries, links, invalid UTF-8, and invalid JSON are rejected.
  - Serialization back to identical files.
  - Address parsing and resolution into nodes, collections, text fields, and
    value fields.
  - Whole-project validation that reports each issue's rule and address,
    including identities, slugs, fields, file references, missing and orphan
    files, and text encoding.
- **Done:** [read tools](api.ts) with [focused tests](api.test.ts).
  `ProjectSession` opens a validated project and implements `outline`, `read`,
  `search`, `more`, and `describe`, with revisions, truncation, cursors, and
  presentation order. Its `invoke` method is the tool boundary: it rejects
  unknown tools and arguments and returns the contract's error shape. The
  read examples in the [API contract](api.md#worked-example) are assertions
  in the tests. History reads and stale-cursor rejection after edits await
  later commits.
- **Done, reviewed:** the [write-ahead journal](journal.ts) with
  [tests](journal.test.ts). A batch's new contents are stored as Git blobs; a
  journal listing paths and blob IDs is published by atomic rename in
  `.git/cold-open/`; files are applied with `project.json` last; and the
  journal is removed. `replayJournal` completes a published batch after a
  crash and discards an unpublished one. Both first check that the repository
  directory is absolute and holds `.git` and `project.json`, so an empty or
  wrong directory cannot redirect writes. Writes are confined to
  `project.json` and the paths `textFilePath` can produce, checked by the same
  rules; deletions remove emptied owner and shard folders, even when a replay
  finds the file already gone; and renames retry briefly on transient Windows
  lock errors. Tests inject a crash after every step, including during replay,
  on memory storage, and run complete batches on disk and memory. A test
  reproduces the memfs rename bug, so it fails once the `unlinkBeforeReplace`
  workaround is no longer needed.
- **Done:** the [edit engine](edit.ts) with [tests](edit.test.ts).
  `ProjectSession.openWritable` replays any interrupted journal, then accepts
  `edit` batches of `replaceText`, `setField`, and `retitle`. Batches run one
  at a time, resolve addresses against their base revision, apply in order to
  a copy, validate the final state, write through the journal, and only then
  advance the revision; stale revisions and cursors are rejected.
  `replaceText` uses [text matching](api.md#text-matching), requires
  `expectedCount` matches, lists candidates for ambiguous quotes, and notes
  quote-style or line-break differences. Edits to annotated text return
  `unsupported` until annotation remapping. `invoke` is now asynchronous.
- **Done:** the change tools, with [tests](history.test.ts).
  [changes.ts](changes.ts) compares two snapshots by `$id` (added, removed,
  moved, slug changes, reordering, and field changes) and produces unified
  line hunks with word-level changes; [history.ts](history.ts) loads commits
  with isomorphic-git, commits only `project.json` and `files/`, and lists the
  log. `changes`, `status`, `commit`, and `history` (optionally for one node or
  field, followed by `$id`) are session tools, and edit results now include
  diffs. Committing advances the revision because `HEAD` moved.
- **Done:** replacements keep the original form (quotes, spacing, line
  breaks) of whole words that `find` and `replace` spell identically, inserting
  only the changed middle; `replaceText` accepts `lines` to limit matching;
  `outline` and `read` report each collection member's 1-based `position`
  and omit empty objects. The [agent brief](eval/agent-brief.md) and
  [cards](eval/cards.md) (A11, H15) are updated.
- **Done:** the [regression set](eval/regression.md): 20 read cards with
  answer keys computed from the fixture and 12 edit cards (including H16,
  which needs `lines` or more context), checked together by
  [check-regression.ts](eval/check-regression.ts).
- **Done:** the first [regression run](eval/runs/2026-12-18-regression-1/results.md)
  (31 of 32), and two brief sentences that fixed its failure and halved the
  cost of deep outlines.
- **Done:** annotations, in three commits: the `annotate`
  operation (whole field, quote, span, or lines), stored with the source text
  and its `sha256:` version; validation that ranges, versions, and targets
  agree with the text; `setField` limited to an annotation's `body` and
  `resolved`; and a `quote` preview in `read`. Also done: remapping through
  `replaceText`, `setField`, and `retitle` with [annotations.ts](annotations.ts)
  (boundary insertions stay outside, interior ones join, partial
  replacement clips and touches, full replacement detaches), and an
  `annotation` change kind reporting each effect with its line span. H2 is
  runnable, and H17-H19 add annotation cards to the regression set.
- **Done:** [regression run 2](eval/runs/2026-12-18-regression-2/results.md):
  36 of 36.
- **Done:** `setSlug` and `freshenSlug` (scenario steps 5 and 6). A rename
  writes only `project.json`, since text is stored by identity; descendants'
  addresses and annotation references follow. `freshenSlug` derives from the
  current title, or the first eight words of the first text field. Sibling
  slugs are checked on the final state, so one edit can swap two; a final
  duplicate is a `collision` naming the operation. Cards H20 and H21 cover
  both steps.
- **Done:** `move`, `insert`, batch labels, and `through` (scenario step 7). Moves
  keep every identity, so text files and annotations stay with the nodes and
  only `project.json` is written; inserted nodes get fresh identities
  throughout, with long text stored by identity. Labels (`@dinner`) name
  nodes inserted earlier in a batch, and the result gives their final
  addresses. Slugs of placed nodes are checked on the final state, and a
  collision names the operation that placed the node. H4 and H5 are
  runnable; H14 now asks for a removal, the one operation still unsupported.
  The restructuring example in [api.md](api.md#worked-example) runs as a test.
- **Done:** our own [agent loop](agent/loop.ts) over the Responses API, with
  a model deployment (GPT-6.1-Sol) in an Azure AI Foundry project, signed in
  with `az login`. Tools are [defined in code](agent/tools.ts) and sent with
  each request; an [adapter](agent/adapter.ts) keeps one session per
  conversation, supplies revisions to `edit`, hides them from results, and
  requires a read before the first edit of each turn. History stays in the
  loop (`store: false`), with reasoning carried forward encrypted. The
  instructions are the Brief section of the [agent brief](eval/agent-brief.md);
  its Tools section matches the tool definitions, which a test checks. A
  [smoke run](eval/runs/2026-12-19-agent-smoke/A11.md) answered A11 in three
  depth-1 outlines.
- **Done:** an [agent regression runner](eval/run-agent.ts) that runs the
  regression cards through the agent loop, four at a time, within the
  deployment's quota (read with `az`) by way of a
  [rate limiter](agent/limiter.ts). The [first run](eval/runs/2026-12-19-agent-regression/summary.md)
  passed all 40 cards in 92 s, with no throttling.
- **Done:** `remove` (scenario step 9): a collection member with its subtree
  and text files, or an annotation. Annotations on removed text are detached,
  not deleted, and later operations on a removed node in the same batch fail
  with `not_found`. H14 is now an edit card.
- **Done:** the agent has `changes`, `status`, `history`, and `commit`. It
  commits only when asked, and the adapter makes it read again before
  editing after a commit.
- **Done:** the stage 4 scenario, steps 1-9 ([scenario.ts](scenario.ts)). The
  author outlines and searches, edits a beat and a passage, annotates a line
  and edits before it (the note shifts and keeps its quote), retitles and
  then freshens I.9, swaps two Act II slugs and is refused a collision, moves
  I.10 to Act II, and commits. The agent then reviews that commit, makes the
  change the note asks for, resolves the note, and commits on top. Content,
  identities, order, anchors, and ancestry are checked after each step.
  [scenario.test.ts](scenario.test.ts) scripts the agent's model calls;
  `node spikes\browser-git-authoring\eval\run-scenario.ts` uses the live model
  (same environment variables as below). The
  [first live run](eval/runs/2026-12-19-scenario/agent-turn.md) passed in six
  steps: history, changes, two reads, one edit, commit.
- **Not done:** step 10 (branch, conflicting edits, explicit merge). The
  spike was frozen here; see [findings](findings.md).

Run the agent with its configuration only in the environment, never in a
file:

```powershell
$env:FOUNDRY_ENDPOINT = '<project endpoint>'
$env:FOUNDRY_DEPLOYMENT = '<model deployment>'
$env:FOUNDRY_TENANT = '<tenant, if not az login''s default>'
node spikes\browser-git-authoring\agent\run.ts --transcript <file> "What is the third scene of Act II?"
```

`--dir <repository> --writable` edits a disposable workspace from
`explore.ts --new-workspace`. Transcripts use the console's format, so
[run-stats.ts](eval/run-stats.ts) reads them, and add each model call's
usage: input (with the cached part), output, and reasoning tokens.

A [fresh-agent edit run](eval/runs/2026-12-17-fresh-edits/results.md) used the
console's writable mode (`--new-workspace`, then `--dir <repository>
--writable`), which refuses anything inside the ColdOpen checkout. All ten
runnable edit cards passed an independent [check](eval/check-edits.ts) of
every project file.

```powershell
node --test spikes\browser-git-authoring\project.test.ts spikes\browser-git-authoring\api.test.ts spikes\browser-git-authoring\journal.test.ts spikes\browser-git-authoring\edit.test.ts spikes\browser-git-authoring\changes.test.ts spikes\browser-git-authoring\history.test.ts spikes\browser-git-authoring\annotations.test.ts spikes\browser-git-authoring\eval\regression.test.ts spikes\browser-git-authoring\eval\run-agent.test.ts spikes\browser-git-authoring\agent\agent.test.ts spikes\browser-git-authoring\agent\limiter.test.ts
```

To evaluate the read tools as an agent would, use the [console](explore.ts)
against the [candidate task cards](eval/cards.md). It accepts a tool name, a
positional address or query, and `key=value` arguments, and reports each
result's size in characters and `o200k_base` tokens:

```powershell
node spikes\browser-git-authoring\explore.ts                      # interactive
node spikes\browser-git-authoring\explore.ts outline script/acts  # one command
node spikes\browser-git-authoring\explore.ts --batch calls.txt --transcript run.md
```

A [baseline run](eval/runs/2026-12-17-baseline/results.md) of 48 cards
led to [text matching](api.md#text-matching) that treats quote, dash,
ellipsis, and whitespace variants as equal; `search` filters and a summary
mode; short texts shown whole in `outline`; `$id` omitted from outline
entries unless requested; and recovery hints in errors. A
[rerun](eval/runs/2026-12-17-rerun/results.md) of the 12 affected cards cut
calls from 30 to 12 and output tokens from 28,790 to 6,717.

A [fresh-agent run](eval/runs/2026-12-17-fresh-gpt61sol/results.md), with
two GPT-6.1-Sol sub-agents given only the [agent brief](eval/agent-brief.md),
answered all 48 cards. It led to: `truncated` meaning exactly that more
follows (with `offset` on continuation pages); `caseSensitive` and
`wholeWord` search options; excerpts that may include neighboring lines; the
owning node in `outline`'s `wrong_kind` error; and console fixes for
shell-split arguments, `/` as the root, UTF-8 batch files, failed commands in
transcripts, and nonzero exit codes.

## Proposed architecture

Explore a creative-authoring SPA in which the author and agent take turns
editing one browser-local project through a shared structural API. Use
isomorphic-git for version control and investigate LightningFS for browser
storage. Keep a readable hierarchy and ordinary text diffs without exposing
an unrestricted shell or requiring a server-side Git checkout.

This is distinct from the existing
[Git-native collaborative authoring proposal](../git-authoring/README.md),
which starts with the Git CLI, native files, and concurrent worktrees. This
proposal starts with browser-local storage, API-only mutations, and exclusive
turn ownership. It does not replace that experiment or the
[broader design discussion](../../docs/design.md).

## Motivation and boundaries

The desired experience is analogous to VS Code, Git, and a coding agent, but
presented through a creative-writing interface: a project outline, rendered
Markdown, editing, annotations, conversation, history, and agent assistance.
The agent should guide or perform substantial work such as type-guide
authoring, migrations, and merge resolution.

Normalized node/edge storage can obscure the hierarchy and make raw diffs
difficult for an agent to interpret. Conversely, unrestricted filesystem and
shell access complicate a multi-user server. This proposal keeps hierarchical
documents and Git while putting all project mutations behind an API.

The existing Earnest
[structural JSON mockup](../earnest/mockups/structural-json/project.json)
and its [documentation](../earnest/mockups/structural-json/README.md) are the
starting fixture. Do not modify those fixtures merely to document this plan.

## Project representation

- One root structural JSON document contains the complete manuscript
  hierarchy and the ordering of its collections.
- Short values and small subordinate objects remain inline. A text field
  may instead contain `{"$file": "..."}` pointing to a UTF-8 text file.
- Large scene text will normally be external, avoiding JSON escaping and
  preserving ordinary multiline text search, replacement, and diffs.
- The expectation is that structural JSON may be around 100 KB or less;
  this is a hypothesis to measure, not a limit or established result.
- Stable node identity is separate from semantic address, display title,
  narrative position, and Git object identity.
- Arrays preserve author-defined order. Serialization must not alphabetize
  scenes or otherwise reorder narrative content.
- Use deterministic indentation, line endings, escaping, and object-field
  ordering so unrelated content does not change during serialization.

Illustrative text reference:

```json
{
  "$id": "25c96788-3df6-4aa7-a532-ccc5064303e8",
  "$slug": "i-1-cucumber-sandwiches-and-marriage",
  "title": "I.1 - Cucumber Sandwiches and Marriage",
  "text": {
    "$file": "text.txt"
  }
}
```

This fragment is illustrative, not a complete schema. The [stage 1 contract](schema.md)
defines field-based filenames, identity-keyed storage, and UTF-8/LF encoding.
The example is stored at
`files/25/25c96788-3df6-4aa7-a532-ccc5064303e8/text.txt`, keyed by the owning
node's `$id` and field rather than its logical path.
Only field-based `.txt` and `.md` basenames are allowed: plain-text Earnest
scenes use `text.txt`, while Markdown notes could use `notes.md`. Portable
logical paths use `/` regardless of the host operating system. Moving or
renaming a node changes only `project.json`; its text files stay in place.

### References and collection growth

Do not initially implement arbitrary externalization of structural subtrees.
Two narrower reference uses remain candidates:

- The conversation collection may live in a separate JSON document, with a
  reference from the root. Turn text payloads may themselves use `$file`.
- Annotations may use `$ref` to target nodes or fields, including inline
  content that has no physical file.

The [stage 1 contract](schema.md#logical-references) defines logical `$ref`
targets using node identity, path, and an optional text-field name. They do
not load external documents or recursively embed their targets. External
conversation references remain deferred; the fixture keeps the conversation
and fragment arrays empty.

Resolved or obsolete annotations can be removed from the current collection.
Committed history retains their previous versions; annotations need not
accumulate indefinitely in the active project.

## Logical addresses, slugs, and identity

A logical address follows field names and semantic child names, not array
indices. For example:

```text
script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text
```

List fields contribute named path steps. Collections are ordered arrays of
nodes carrying `$id` and `$slug`; sibling slugs are unique. Array order defines
narrative order. Numbers appearing in a title or slug are descriptive, not
position keys.

The [schema contract](schema.md#logical-addresses-and-file-references) defines
slug generation, restricted address segments, reserved names, and collision
rules. The future API must enforce these and reject anything that cannot be
converted unambiguously to a logical address. Project paths must not grant
access to Git internals or escape the project content namespace.

Changing a title normally preserves its slug. Provide an explicit slug
freshening operation or an optional parameter that requests freshening as
part of an edit. A freshened address is generated and collision-checked by
the API, not chosen through uncontrolled filesystem edits.

Retain an immutable UUID per node. UUIDv4 is a sufficient starting choice;
UUIDv7 is not shorter. Both are 128 bits and normally have 36-character
hyphenated representations. Agents should generally address nodes through
readable paths and receive IDs from tools, not manufacture or transcribe
identities. Moves and renames preserve identity; copies receive new identity.

## Shared structural API

The authoring client and agent inspect the project and effect changes through
the same API. No caller edits structural JSON using shell replacement,
unvalidated raw file writes, or an alternate mutation channel.

Candidate operations include:

```text
read(path)
set(path, value, expectedRevision)
replace(path, expectedText, replacement)
move(source, destination)
rename(path, newName)
freshenSlug(path)
externalize(path)
inline(path)
```

These are illustrative contracts, not implemented signatures. Text placement
and migrations can eventually be guided by type guides, but the spike does
not yet require automatic size-based or end-of-turn repackaging.

Each mutation should:

1. Check ownership and stale-state preconditions.
2. Plan the final JSON, logical namespace, file changes, and reference updates.
3. Validate the complete plan, including collisions, before writing.
4. Execute without interleaving another mutation.
5. Validate completion and establish a recoverable successful checkpoint.
6. Report failures explicitly rather than returning partial success.

### Renaming and moving

Renaming a slug or moving a node changes its logical address and updates
affected references, but text files are stored by identity and do not move.
Inline nodes have logical addresses even though they have no files.

Validate against the final namespace, not independent intermediate names, and
reject plans whose final state collides. Sibling swaps such as `A <-> B` need
no temporary paths.

A parent rename or subtree move produces a `project.json` edit only.
Relocating an inline subtree can produce a larger textual JSON diff; that does
not make the structural operation ambiguous.

## Annotations

Annotations identify a target node and field, a readable logical path, and
a text range. The path may resolve to inline text rather than a physical
file. Stable identity allows the same target to be recognized across
renames, moves, and divergent timelines.

The future API updates impacted target paths and ranges during known structural
and text edits. The [annotation contract](schema.md#annotation-contract) adopts
LF-normalized text, half-open UTF-16 ranges, retained source evidence, and
conservative detachment semantics from the CodeMirror exercise. After merges
or ambiguous replacements, preserve uncertainty explicitly rather than
silently attaching to another passage. No new mapping algorithm is implemented
in stage 1.

Historical annotations resolve against the historical project revision.
Removing an active annotation does not rewrite committed history.

## Browser runtime, persistence, and remote sync

Initially both authoring and agent-directed project operations run against
the same browser workspace. Investigate LightningFS as the browser filesystem
and place Git/project work in a Web Worker to avoid blocking rendering.
Agent inference, credentials, and runtime integration still need a separate
design; browser-local tool execution does not imply embedding provider secrets
in browser code.

The service may provide an authenticated, repository-scoped Git CORS proxy
to a GitHub repository. The proxy transports Git operations; it is not itself
a backup of unpushed edits. GitHub authentication and repository access need
validation before remote integration.

Distinguish these user-visible guarantees:

- Saved locally: browser storage has persisted the edits.
- Checkpointed: a local Git commit records a completed turn or explicit save.
- Backed up remotely: the relevant commits have successfully been pushed.

Browser quota exhaustion, eviction, tab termination, and clearing site data
must not be hidden behind a misleading "saved remotely" indication.

An agent workspace on an Azure network drive is a possible later alternative,
not part of this initial browser-only model. A drive is a storage substrate,
not an ownership or synchronization protocol.

## Recovery within a turn

The API is the sole mutator of its project filesystem. Preflight planning
handles predictable errors, but an exception, quota failure, or browser
termination can still interrupt a multi-file operation.

Staging after each successful operation is a candidate recovery checkpoint.
However, a failed operation may have created untracked files, and an
interrupted multi-file staging sequence may leave a valid but partially
updated index. Restoring tracked files from that index is not sufficient.
The primary concern is partial application state, not Git repository
corruption.

Before implementation, select and verify a recovery mechanism that:

- Identifies the last fully successful operation checkpoint independently of
  a potentially half-updated index.
- Records the exact affected paths, including new and temporary paths.
- Restores only in-scope changes without losing prior successful operations.
- Survives process termination, not merely caught exceptions.
- Prevents turn commits while recovery is outstanding.

A durable operation record and a saved Git tree are candidates. Do not assume
isomorphic-git or LightningFS provides a transaction across working files,
annotations, and index updates. Recovery records serve operational recovery,
not a second source of user-facing historical diffs.

## Turn ownership, branches, and workspaces

### Initial ownership model

- One browser workspace has one active timeline branch.
- The author and agent alternate exclusive write ownership.
- Ownership is enforced at the API boundary, not just by disabled UI controls.
- Mutations are serialized; ownership transfer rejects stale requests from
  the preceding owner.
- Initially one tab owns the workspace. Other tabs must be read-only or
  explicitly acquire ownership.
- No branch or worktree is required for each ordinary turn.

A workspace tracks its current branch, owner, turn-start commit, working
files, and last successful recovery checkpoint.

### Completing and handing off a turn

1. Stop accepting edits from the outgoing owner.
2. Flush pending editor operations.
3. Validate the project and complete its recovery checkpoint.
4. Commit the completed turn on the active timeline branch.
5. Give the incoming owner the new baseline and preceding turn's Git diff.

Creating an explicit save/checkpoint and handing ownership to the agent are
different actions. A save can leave the author as owner. An interrupted or
failed completion must not silently transfer ownership or report a commit.
The exact crash/retry protocol around commit creation and ownership transfer
remains to be verified.

### Alternatives and merges

Branches represent intentional alternatives: exploring another direction,
continuing from an earlier turn, or preserving work before integration.
Before switching branches, commit, explicitly preserve, or discard pending
work. Do not silently carry dirty state across timelines.

Merges run under exclusive ownership from a recoverable starting point.
Resolve text conflicts and validate the resulting JSON, identities,
addresses, collection ordering, and references before committing. A clean
text merge is not proof of a valid project. Concurrent independent workspaces
and automatic background integration are outside the initial scope.

## Diffs and agent context

Use ordinary Git changes and endpoint diffs as the initial source of
"what changed during the preceding turn," supplemented by its conversation
and summary. Do not reconstruct history by replaying or collapsing API calls.

Git infers renames from snapshots; delete/add presentation is acceptable when
similarity detection does not identify a rename. Stable node IDs and context
help explain these cases. No custom semantic diff engine is required initially.
Any future enhanced view can compare committed snapshots rather than require
a complete historical operation log.

## Questions for later implementation stages

Do not implement these as part of this documentation task.

- Extend the stage 1 schema when populated conversations/fragments and
  separately stored conversation documents are needed.
- Verify isomorphic-git/LightningFS recovery, locking, index, and multi-tab
  behavior rather than assume native Git filesystem guarantees.
- Measure retained storage and processing for repeated small text edits:
  Git compatibility and packfile support alone do not prove useful delta
  compression or acceptable browser quota use.
- Measure full-outline reads, focused edits, and large structural moves with
  the complete Earnest fixture.
- Exercise sibling swaps, slug collisions, subtree moves,
  and inline/external text migration without content or identity loss.
- Exercise annotation mapping, obsolete-note removal, historical access,
  and ambiguity after merges.
- Inject failures during file writes, JSON/reference updates, staging,
  commit creation, and handoff; recover to a complete successful state.
- Verify preceding-turn diffs, branching from history, merge conflicts,
  post-merge validation, and explicit local-versus-remote save status.
- Resolve browser agent integration and scoped GitHub proxy authentication
  before attempting hosted or credentialed evaluation.
