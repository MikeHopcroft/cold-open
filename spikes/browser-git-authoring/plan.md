# Progressive exploration plan

**Status: stages 1 and 2 complete, validated on Windows with disk and memory
filesystems. Later stages remain planned and are not implemented.**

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

Keep the project core independent of the CLI presentation. Both scripted
consumers and the eventual Azure tools call the same API.

### Logical project surface

- `ls`/`tree` analogues: named children, narrative order, types, and bounded
  outlines.
- `cat` analogue: read fields and resolve external text.
- `grep` analogue: literal search scoped to a logical subtree, with explicit
  result coverage and revision-bound matches.
- Edit operations: range changes, expected-text replacement, new text/node
  creation, ordered insertion/reordering, key/slug rename, and structural move.
- Annotation creation/removal and mapped updates through accepted changes.
- Inline/external text migration when needed by a scenario.

### Repository surface

- Status and staging/checkpoint operations.
- Commits, history, explicit revision reads, and endpoint comparisons.
- Branch creation/switching and merges when the scripted scenario reaches them.

Do not promise a literal reflog API or native Git feature parity. Verify library
support for any reflog/recovery requirement separately. Diff presentation may
need an existing text-diff formatter over Git tree/blob comparisons; do not
reconstruct user-facing history from a collapsed API operation log.

Use one owner and serialized mutations. Each operation checks stale state,
plans its complete final namespace, validates before writing, updates affected
files/references/annotations, and establishes a successful recovery checkpoint.
Swaps and case-only renames require safe intermediate paths and final-state
collision checks.
Enforce the schema's per-segment and total relative-path limits and preflight
host-specific absolute/component limits for every affected descendant and
temporary rename path before writing. Errors identify the offending path and
limit; never silently truncate slugs or switch to UUID-backed storage.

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
5. Explicitly freshen its slug and relocate the associated text files.
6. Swap two sibling names; reject a separate final-name collision.
7. Move a scene between acts while preserving identity and collection order.
8. Complete the author turn and inspect its changes as the agent.
9. Address or remove the annotation and complete the agent turn with a summary.
10. Create an alternative branch, make conflicting edits, and exercise an
    explicit merge followed by project validation.

Introduce operations only when their scenario needs them. Use a single working
copy and active branch; do not create linked worktrees or per-turn branches.

Inject a failure during a multi-file rename to prove recovery to the last
fully successful operation. Deepen failures around staging and commit/handoff
only after selecting the recovery checkpoint mechanism. Include created,
temporary, and untracked paths; do not assume the current index is complete.
Do not claim process-termination recovery based solely on a caught exception.

**Acceptance:** Compare expected content, identity, order, references, anchors,
commit ancestry, and ownership at each boundary. A clean textual merge must
still pass structural validation. Failure evidence identifies what was
recovered and which guarantees remain untested.

## 5. Inspect exploration output and diffs

The CLI should print:

- The exact retained workspace location and relevant commit IDs.
- Outlines, focused reads, and search results.
- Changed-file summaries and text diffs between explicit revisions.
- Annotation mapping/detachment evidence and turn summaries.
- Explicit errors for intentionally rejected operations.

Inspect whether these are understandable without repeatedly dereferencing UUIDs.
Accept rename-as-delete/add output when the comparison cannot identify a
rename; retain identities and conversational context. Use Git snapshots as
the historical authority, not a second operation-derived diff system.

Measure structural JSON size, edit/read latency, and retained storage growth
under repeated small text edits. Distinguish processing cost from disk growth
and loose-object storage from any verified packing behavior. Do not assume
packfile support implies useful delta compression.

**Acceptance:** The author can inspect the completed scenario and explain its
changes from the outputs and files. Record limitations and measurements in
the README rather than infer browser-scale or production guarantees.

## 6. Integrate an Azure agent with Node-hosted tools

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

## Deferred browser qualification

The Node-first sequence exercises the intended Git library but does not replace
the browser design. Later run relevant scenarios with LightningFS and Web
Workers, covering quotas, persistence, tab ownership, worker termination,
local-versus-remote save status, and authenticated Git transport.

Server-side agent workspaces are another possible use of the Node core, not a
commitment to Azure network drives or concurrent writers. Workspaces still need
isolation and explicit ownership; storage alone is not synchronization.
