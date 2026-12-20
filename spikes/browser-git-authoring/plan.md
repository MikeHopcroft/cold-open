# Progressive exploration plan

**Status: frozen; see [findings](findings.md).** Stages 1-3 are complete,
validated on Windows with disk and memory filesystems. Stage 4 steps 1-9 run
as a checked [scenario](scenario.ts); step 10 (branch and merge) and the
in-scenario failure injection were not done. Stage 5 was not started beyond
the [console](explore.ts). Stage 6 was largely done early, for evaluation: an
[agent loop](agent/loop.ts) against a live model deployment, without
API-enforced ownership. Browser qualification and type guides remain
deferred. The plan below is kept as written, with status notes.

Implement the [design](README.md) progressively, starting with a Node CLI and
the real filesystem. Use isomorphic-git as a library, not the Git executable.
Introduce browser storage and Azure agent integration only after deterministic
local scenarios establish the representation and editing behavior.

Each phase should have an independently runnable result and explicit acceptance
evidence. Implement only the operations needed by the next scenario, rather
than a complete authoring platform or general-purpose Git abstraction.

## 1. Settle the schema and reorganize the Earnest fixture once

**Completed:** [schema contract](schema.md), [TypeScript shapes](schema.ts),
[canonical fixture](fixture/project.json), and [focused checks](fixture.test.ts).
The selected representation is ordered arrays with `$id` and `$slug`.
All 182 existing UUIDs and the original content/order are preserved; structural
JSON is 52,374 bytes with 31 external scene `text.txt` files. Six focused checks
and strict TypeScript checking pass. Annotation semantics are specified from
the prior CodeMirror exercise, not reimplemented. No Git repository, editing
API, or extra dependencies were introduced.

**Revised for stage 3:** the slug-path equivalence and logical-path physical
folders listed below are superseded by
[identity-keyed text storage](schema.md#physical-storage-by-identity). Logical
addresses and their limits are unchanged.

Start from the existing
[structural JSON mockup](../earnest/mockups/structural-json/project.json)
and [original project](../earnest/project.json). Preserve the source assets and
create one canonical fixture for this spike after the schema is agreed.
Ordinary fixture files may live inside ColdOpen; a fixture Git repository may
not. Do not initialize a nested repository around these assets.

Resolve:

- Ordered collections with unique semantic child names and stable UUIDs.
- Logical address syntax, slug normalization, reserved names, and collision
  handling. Slugs must not derive their meaning from array position.
- Retain slug-path equivalence, with 64-character segments, a 240-character
  total project-relative address/path budget, and separate host-specific
  absolute-path checks. The [schema contract](schema.md#path-length-limits-for-the-api)
  defines counting, preflight, and rejection requirements for the later API.
- `$file` basenames relative to their owning logical object, with field-based
  `.txt`/`.md` names and physical folders derived from logical paths.
- Logical annotation references versus any external conversation reference.
- Explicit slug freshening, independent of ordinary title edits.
- Annotation targets, source text versions, coordinates, and lifecycle.
- Deterministic serialization without changing narrative order.

### Draw on the completed CodeMirror annotation exercise

Do not redesign range mapping from scratch. Review and reuse or narrowly adapt
the storage-independent work in:

- [Text editing and annotation tracking](../text-editing-annotations/README.md).
- [Canonical text changes and annotation mapping](../text-editing-annotations/text.ts).
- [Focused text and annotation tests](../text-editing-annotations/text.test.ts).

That exercise established a common change model for headless CodeMirror
transactions and agent literal replacements:

- LF-normalized text and half-open UTF-16 ranges, with explicit Unicode checks.
- Revision-bound changes in original-document coordinates and stale-base
  rejection, including verification of the actual editor base text.
- Conservative endpoint behavior: boundary insertions stay outside; interior
  insertions extend the range; partial replacement retains surviving anchors
  and marks them touched.
- Full replacement of the original anchored text detaches the range, even if
  the inserted text is equal. Do not silently attach to another equal phrase.
- Attachment, touched state, source-text staleness, and resolution are distinct.
- Undo needs the prior annotation state as well as inverted text changes.
- Agent replacement requires explicit, unchanged matches; ambiguous,
  incomplete, or stale match selections reject rather than guess.

These are verified experimental semantics to draw on, not an already adopted
production schema. Record any intentional departures and carry the relevant
edge cases into this spike's tests. Keep Dolt persistence, paragraph splitting,
and the previous gateway implementation out of the new storage dependency
unless a concrete need is established.

**Acceptance:** Resolve the canonical fixture back to its logical content and
compare all manuscript text, beats, metadata, ordering, and empty collections
with the intended source. Check unique IDs/names and reference resolution.
Decide the initial annotation contract using the prior results before adding
new mapping logic.

## 2. Create a fresh disposable repository for each run

**Completed:** [disk/memory workspace creation and cleanup](workspace.ts),
[creation-only command](create-repository.ts), and [focused tests](workspace.test.ts)
are implemented, type-checked, and runtime-validated on Windows after cleanup
review and execution approval. Six workspace checks pass, including the same
fixture/commit/isolation/cleanup scenario against native `fs` and memfs and
explicit checks that memory runs create no disk parent. Filesystem and temporary
root are injectable; the memory-only CLI is smoke-tested. See the
[cleanup review checklist](README.md#cleanup-review-checklist). Other operating
systems, browser storage, durability, and cross-session reclamation remain
unverified or out of scope.

Prefer building from the canonical fixture on every run:

1. Allocate a fresh workspace.
2. Copy the fixture into it.
3. Initialize a repository with isomorphic-git.
4. Stage and commit the fixture using a synthetic local identity.
5. Return the workspace handle and initial commit ID.

Do not maintain or clone a separate source Earnest repository initially.
Neither source repositories nor run repositories may be nested inside the
ColdOpen checkout. Local runs need no GitHub account, network, or CORS proxy.
Do not change user/global Git configuration.

### Workspace ownership and cleanup

- Use the OS temporary-directory API to allocate a unique directory outside
  the checkout; do not construct deletion targets from environment variables.
- Return an owned workspace handle rather than accept arbitrary cleanup paths.
- Persist a unique ownership marker and verify it against the handle before
  deletion.
- Resolve and check the exact target. Reject blank paths, roots, the ColdOpen
  checkout, its ancestors, unexpected symlinks/junctions, and mismatched markers.
- Never recursively delete a broad temporary root or use wildcard cleanup.
- Retain inspection runs and print their exact locations. Automated tests
  remove only the workspaces they created; failures report inspection paths.

Inject the filesystem and workspace root. Investigate a Node-compatible memory
filesystem such as memfs for disposable tests, verifying compatibility with the
specific isomorphic-git operations used. Do not add a generic filesystem
framework.

**Acceptance:** Repeated runs create independent repositories with identical
logical starting content. Rejected cleanup targets remain untouched. Disk runs
can be preserved and inspected. Memory runs, if supported, execute the same
basic scenario without creating project files on disk.

Memory results do not prove disk durability, browser quota handling, or crash
recovery. Those require separate evidence.

## 3. Implement a small exploration and editing API

**Completed:** every tool and edit operation in the [API contract](api.md)
except reads of past revisions and branch/merge, with focused tests; see the
[README's progress log](README.md#progress-log).

Keep the project core independent of the CLI presentation. Both scripted
consumers and the eventual Azure tools call the same API. The
[API contract](api.md) defines the tools, addresses, revision tokens,
truncation, errors, and worked examples:

- Structure: `outline`, `read`, `search`, and `describe`, with `more` for
  continuing truncated results.
- Changes: `changes`, `status`, and `history`, comparing Git snapshots by
  `$id` so moves and renames are reported as such.
- Edits: atomic `edit` batches of quoted-text and structural operations that
  resolve addresses against the batch's base revision, annotation creation and
  removal with mapped updates, and `commit`.
- Branches, merges, and inline/external text migration only when the scripted
  scenario reaches them.
- The schema is the built-in default from [project.ts](project.ts), passed to
  every function as a value. Project-defined
  [type guides](#deferred-type-guides) are deferred.

Do not promise a literal reflog API or native Git feature parity. Verify library
support for any reflog/recovery requirement separately. Text diffs use
`@codemirror/merge` over Git tree/blob comparisons, as described in the
[API contract](api.md#changes); do not reconstruct user-facing history from a
collapsed API operation log.

Use one owner and serialized mutations. Each operation checks stale state,
plans its complete final state, validates before writing, updates affected
files/references/annotations, and establishes a successful recovery checkpoint.
Text is stored by identity, so structural operations write only `project.json`;
text edits, creation, removal, and inline/external migration also write or
delete files under `files/`. No temporary rename paths are needed.
Enforce the schema's per-segment and total logical-address limits for every
affected descendant, and check host limits for the workspace root and physical
paths. Errors identify the offending address or path and limit; never silently
truncate slugs.

### Before implementation

1. **Done:** the fixture uses [identity-keyed storage](schema.md#physical-storage-by-identity).
   The 31 scene text files live at `files/<shard>/<scene $id>/text.txt`, the
   fixture checks resolve filenames from owner identity, and `$format` is
   `browser-git-authoring/2`. Repository creation copies the fixture as is.
2. Implement the write and recovery mechanism, a write-ahead journal, for a
   batch that changes `project.json` and several text files:
   1. Write each new file's content to the Git object store as a blob.
   2. Write a journal listing each path's new blob ID or deletion, to a
      temporary name, then rename it into place.
   3. Apply the files, writing `project.json` last.
   4. Delete the journal.

   On reopen, replay any leftover journal; every step can be repeated safely.
   A crash therefore loses at most the batch in flight. Staging each
   successful batch and restoring files from the index was also considered:
   isomorphic-git rewrites `.git/index` in place rather than by atomic
   rename, so a crash while staging could corrupt the index and lose every
   batch since the last commit. Verify that rename is atomic for each
   filesystem adapter (native, memory, LightningFS). Read tools do not depend
   on this mechanism.

   **Done:** [journal.ts](journal.ts) with [tests](journal.test.ts), reviewed.
   The journal and temporary files live in `.git/cold-open/`, never in the
   project, and both writing and replay first check that the directory is a
   project repository. Renames retry briefly on transient Windows lock
   errors. On memfs, which leaves a hidden entry when a rename replaces a
   file, the journal removes the old file first; crash atomicity is moot in
   memory, and a test reproduces the memfs bug so the workaround can be
   dropped when it is fixed. LightningFS remains unverified.
3. **Done:** [project.ts](project.ts) validates whole projects, reporting each
   issue with its logical address.
4. **Done:** the CodeMirror text-change model is narrowly adapted in
   [annotations.ts](annotations.ts) from
   [text.ts](../text-editing-annotations/text.ts), and `@codemirror/state`
   and `@codemirror/merge` are dependencies of the root package.

### Implementation order

Build in scenario order so that each slice is independently testable:

1. **Done:** `outline`, `read`, `search`, and `more` over the in-memory
   project, plus `describe`.
2. **Done:** `edit` with `replaceText`, `setField`, and `retitle`, plus
   `changes`, `status`, `commit`, and `history` (scenario steps 1, 2, and 4).
3. **Done:** `annotate` and annotation mapping (step 3).
4. **Done:** `freshenSlug`, `setSlug`, and swaps (steps 5 and 6).
5. **Done:** `move`, `insert`, labels, and `through` (step 7).
6. **Done:** `remove`, including annotations (step 9).

**Acceptance:** Focused tests establish successful operations and explicit
rejection of stale edits, ambiguous replacements, collisions, invalid paths,
and unauthorized writes. Failed operations preserve earlier successful work.
Keep the Git adapter small and avoid speculative alternative backends.

## 4. Execute scripted author/agent turns

Build an assertion-backed scenario from small operations:

1. Read the initial outline and search for a passage.
2. Edit a beat and replace a selected passage.
3. Add an annotation, then edit its target using the shared text-change model.
4. Rename a scene's title without freshening its slug.
5. Explicitly freshen its slug; its text files stay in place.
6. Swap two sibling names; reject a separate final-name collision.
7. Move a scene between acts while preserving identity and collection order.
8. Complete the author turn and inspect its changes as the agent.
9. Address or remove the annotation and complete the agent turn with a summary.
10. Create an alternative branch, make conflicting edits, and exercise an
    explicit merge followed by project validation.

**Status:** steps 1-9 run in [scenario.ts](scenario.ts), checked after every
step. [scenario.test.ts](scenario.test.ts) plays the agent turn with a
scripted model; [eval/run-scenario.ts](eval/run-scenario.ts) runs it with the
live model. Step 10 and the failure injection described below were not done
before the spike was frozen; the [journal tests](journal.test.ts) inject
crashes at every write step, but not around staging, commit, or handoff. Both
turns commit as the spike's fixed author, so ownership is recorded only in
commit summaries.

Introduce operations only when their scenario needs them. Use a single working
copy and active branch; do not create linked worktrees or per-turn branches.

Inject a failure during a batch that writes `project.json` and several text
files to prove recovery to the last fully successful operation. Deepen
failures around staging and commit/handoff only after selecting the recovery
checkpoint mechanism. Include created, deleted, and untracked paths; do not
assume the current index is complete.
Do not claim process-termination recovery based solely on a caught exception.

**Acceptance:** Compare expected content, identity, order, references, anchors,
commit ancestry, and ownership at each boundary. A clean textual merge must
still pass structural validation. Failure evidence identifies what was
recovered and which guarantees remain untested.

## 5. Inspect exploration output and diffs

**Not done, beyond the [console](explore.ts)** (outlines, reads, searches,
`changes`, and transcripts). The `git diff` path filter and the measurements
were not attempted.

The CLI should print:

- The exact retained workspace location and relevant commit IDs.
- Outlines, focused reads, and search results.
- Changed-file summaries and text diffs between explicit revisions.
- Annotation mapping/detachment evidence and turn summaries.
- Explicit errors for intentionally rejected operations.

Inspect whether these are understandable without repeatedly dereferencing UUIDs.
Logical change summaries match nodes by `$id`, so they report moves and renames
directly. Raw Git output names text files by identity; provide a small filter
that reads `git diff` output on standard input and rewrites each
`files/<shard>/<$id>/<field>` path to its logical address, using `project.json` from the
compared commits. Retain identities and conversational context. Use Git
snapshots as the historical authority, not a second operation-derived diff
system.

Measure structural JSON size, edit/read latency, and retained storage growth
under repeated small text edits. Distinguish processing cost from disk growth
and loose-object storage from any verified packing behavior. Do not assume
packfile support implies useful delta compression.

**Acceptance:** The author can inspect the completed scenario and explain its
changes from the outputs and files. Record limitations and measurements in
the README rather than infer browser-scale or production guarantees.

## 6. Integrate an Azure agent with Node-hosted tools

**Largely done, ahead of stage 4, to evaluate the API with a real model:** our
own [agent loop](agent/loop.ts) over the Responses API against a model
deployment, signed in with `az login`, with hand-written tool definitions, a
revision-hiding [adapter](agent/adapter.ts), a [rate limiter](agent/limiter.ts),
and a [regression runner](eval/run-agent.ts). The bounded task below runs as
the [scenario's agent turn](eval/run-scenario.ts). Not done: ownership
enforced in the API, and cancellation. Deterministic tests remain runnable
without Azure.

Only after the deterministic scenario works, expose its API through the chosen
Azure agent integration. Tool implementations run in the Node app against the
same owned workspace. No raw shell or separate structural mutation route is
provided to the agent.

Start with one bounded task: inspect the preceding author's turn, address one
annotation through the API, and finish with an explanatory summary and commit.
Enforce ownership in the API, not just instructions to the model.

Select credentials, model/deployment, transport, limits, and cancellation
behavior explicitly before live evaluation. Keep secrets out of fixtures and
browser code. Deterministic tests must remain runnable without Azure or model
access.

**Acceptance:** Demonstrate the agent reading actual diffs and using the same
validated operations as the scripts. Record tool failures, corrections,
remaining annotation questions, and the final committed result. Do not treat
one live success as evidence of general reliability.

## Deferred type guides

A type guide is project data that defines node types, their fields, and
presentation order, so that authors and agents can change a project's
structure. The [design](README.md#motivation-and-boundaries) expects agents to
author type guides and perform migrations. Nothing in stages 3 to 6 requires
this, so it is deferred.

**Current state:** [project.ts](project.ts) defines one built-in `Schema`
(`defaultSchema`). Validation, address resolution, the walker, and
`ProjectSession` take the schema as a value, and `describe` reports it in a
form a type guide could also produce. A test runs a session against a
different schema: a flat list of beats without scenes. [schema.ts](schema.ts)
describes the same built-in schema as TypeScript types; only the fixture's
shape and validation checks keep the two aligned.

**Driving scenario:** introduce a scene type into a project whose beats are a
flat list, then group the beats into scenes, preserving every beat's identity.

**Questions to resolve:**

- Where guides live (inside `project.json` or in their own files), and their
  own validation.
- How guides are edited, and whether guide edits share `edit` batches with
  content, so that adding a type and migrating nodes is atomic.
- Migration when a guide changes: new required fields, renamed or removed
  fields and types, and what happens to existing nodes.
- An explicit field-order list, because serialization sorts object keys.
- How guides merge across branches, and how historical snapshots are read
  with the guide of their own commit.
- Whether value-field checks, currently code, become declarative.
- Whether `schema.ts` is generated from the default guide or retired.
- Presentation notes in a guide, written by the author or an agent, that say
  what tools should show for a type, for example that an outline of beats
  should give counts rather than text. This is one candidate for keeping deep
  outlines cheap (see the open questions in [api.md](api.md#open-questions)).

**Acceptance:** the driving scenario runs through the API in one validated
batch; reading an older commit uses that commit's guide; and the built-in
schema becomes a guide with no change to existing results.

## Deferred browser qualification

**Not started.** Nothing in this spike has run in a browser.

The Node-first sequence exercises the intended Git library but does not replace
the browser design. Later run relevant scenarios with LightningFS and Web
Workers, covering quotas, persistence, tab ownership, worker termination,
local-versus-remote save status, and authenticated Git transport.

Server-side agent workspaces are another possible use of the Node core, not a
commitment to Azure network drives or concurrent writers. Workspaces still need
isolation and explicit ownership; storage alone is not synchronization.
