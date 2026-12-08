# Text editing and annotation tracking

**Status: stage 1 implemented experiment; stage 2 retired from the active plan.
Not an adopted application architecture.**

Explore semantic text search/editing operations for both a CodeMirror-based
editor and agent tools, backed by one precise change model. First establish
range edits and annotation tracking on a logical text document. Passage semantics
and alternative physical storage remain deferred ideas, not prerequisites.

Build on [Semantic operations](../semantic-operations/README.md). The existing
[passage design](../../docs/design.md#55-prose-granularity-passages) and
[annotation design](../../docs/design.md#73-annotation-notes) contain relevant
open questions; this experiment does not adopt answers or change those contracts.
Coordinate read-view and revision conventions with
[Graph representation and navigation](../graph-representation/README.md).

## Run stage 1

Requires Node.js 22.18 or newer, npm, and Dolt on `PATH` or an absolute path
in `DOLT_BIN`. Validated with Node.js 25.6.1, Dolt 2.8.0,
`@codemirror/state` 6.7.6, and mysql2 3.26.0. From the repository root in PowerShell:

```powershell
npm.cmd --prefix spikes\dolt-story-tree install
npm.cmd --prefix spikes\hydrate-immer-persist install
npm.cmd --prefix spikes\semantic-operations install
npm.cmd --prefix spikes\text-editing-annotations install
$env:DOLT_BIN = 'C:\tools\dolt\bin\dolt.exe'
npm.cmd --prefix spikes\text-editing-annotations test
npm.cmd --prefix spikes\text-editing-annotations run demo
```

Omit the environment assignment if Dolt is on `PATH`. Installs use your
configured registry. The earlier packages must be installed because reused
helpers resolve their own dependencies. No application dependency is added.

`test` typechecks and runs 21 tests: 14 headless text/annotation tests and seven
live Dolt integration tests. No Azure/model access or browser is needed.
`demo` compares equivalent CodeMirror transactions and agent-style literal
replacements, prints the text and detached-anchor evidence, verifies undo,
saves through Dolt, and checks the result after server restart.

The demo preserves a fresh `cold-open-text-*` directory under the OS temporary
directory and prints its path. It contains database `text_edits`, `server.yaml`,
and `server.log`. Tests use separate servers and remove their fixtures.
The reused lifecycle helper binds servers to loopback and stops only its own
child on normal completion, caught errors, or handled interrupts. This synthetic
local experiment uses passwordless `root`.

To browse a preserved run, use that directory as the working directory and
start `dolt sql-server --config` with its `server.yaml`. Connect to the configured
port, database `text_edits`, user `root`, empty password. Stop a manually started
server yourself.

### Implementation

- [text.ts](text.ts): canonical text changes, headless CodeMirror mapping,
  literal search/replacement, annotation policy, and local undo receipts.
- [store.ts](store.ts): logical-view API and atomic semantic-gateway adapter.
- [fixture.ts](fixture.ts): a dedicated single-document node and small fixture.
- [text.test.ts](text.test.ts): deterministic text/annotation scenarios.
- [store.test.ts](store.test.ts): live persistence, rollback, stale/concurrent
  requests, ownership, local undo, and restart tests.
- [demo.ts](demo.ts): an assertion-backed editing/undo/save/restart scenario.

## Motivation and questions

CodeMirror knows the ranges changed by an editing transaction. Agents often
express edits through search/replace or patches instead. Both should feed the
same accepted text changes and annotation transformations,
rather than implement separate notions of text identity.

- What is the smallest useful range-editing contract for both consumers?
- Which annotation updates are mechanical position mapping, and which require
  an explicit attachment policy?
- Later, can known changes preserve passage ids through splits/joins and let
  agents edit across passage boundaries without manipulating storage?

## Implemented scope

**Stage 1 stands on its own as the completed implementation experiment.**
Use one logical text document with a stable view identity and version. Do not
make paragraph boundaries or passage ids part of its core editing contract.
The editing document is a view, not necessarily one stored node.

The originally proposed stage 2 passage-storage adapter is retired from the
active plan. The appendix preserves its questions without making passage
granularity, split/join identity, or cross-passage anchors required follow-up work.

## Experimental architecture

```text
CodeMirror transaction       Agent search/replace or text patch
           \                  /
         Revision-bound text changes
                      |
       Text and annotation mapping
                      |
          Simple document adapter
                      |
        Atomic semantic-operation batch
```

Begin with a directly callable TypeScript API and headless tests using
CodeMirror's state/change facilities where useful. A complete editor UI,
network service, and live agent loop are not prerequisites.

## Stage 1: text changes and annotation tracking

### Text views and coordinates

- Identify a logical text view and its version without exposing its eventual
  paragraph storage. Begin with a simple adapter, such as one backing text
  field; keep any experimental anchor schema local to this spike.
- Define offsets as UTF-16 code units with a canonical newline convention
  compatible with [CodeMirror's document model](https://codemirror.net/docs/guide/#document-offsets).
  Test emoji, combining characters, and CRLF input. Do not equate offsets with
  user-perceived characters.
- Apply non-overlapping changes against the same original document/version.
  Insertions and deletions are range replacements. Reject stale versions,
  invalid ranges, and unsupported overlap instead of guessing coordinates.
- A text-content hash identifies a text version, not the logical document's
  identity across edits. Annotation anchors refer to that document/version.

### Candidate operations

The names and signatures remain experimental. The implementation provides:

| Surface | Operation | Intended behavior |
|---|---|---|
| Editor/common core | `applyTextChanges(view, expectedVersion, changes)` | Apply precise range replacements atomically. |
| Agent discovery | `searchText(scope, query, options)` | Return revision-bound matches with context and explicit result coverage. |
| Agent edit | `replaceMatch(match, expectedText, replacement)` | Replace one identified match after verifying the base and expected text. |
| Agent edit | Explicit multi-match replacement | Require an explicit selection or expected match count; never silently replace an ambiguous first match. |
| Local undo | Restore an edit receipt | Verify current text/anchors match the receipt, then restore both under a fresh gateway version. |
| Annotation | Create/resolve a range annotation | Capture anchors and what was seen; map existing anchors through accepted changes. |

Start with literal search. Treat fuzzy matching as discovery, not implicit write
permission. Search ordering and scope are defined for one logical document;
matching across synthetic passage separators is deferred. A patch must target a specified
complete text view or bounded text
slice with sufficient base information; IDs, omission markers, and descriptive
graph envelopes are not editable prose. A patch adapter is deferred: it is not
needed to establish the common range-change model.

Return the accepted new version and enough mapping/change information to update
the editor and explain agent edits. Reuse gateway ownership and serialization;
do not introduce a second independent writer protocol.

### Annotation policy

The implemented conservative policy was selected for this experiment, not
adopted as a production contract:

- Ranges are nonempty, half-open UTF-16 ranges. Insertions exactly at the start
  or end stay outside; insertions strictly inside become part of the range.
- Partial deletion/replacement retains the surviving anchor and marks it
  `touched`. A replacement crossing an endpoint clips the anchor to surviving
  original text; a replacement wholly inside the range remains inside it.
- If all original range characters are deleted/replaced, detach the anchor
  (`range: null`), even if the replacement has the same text. Do not select
  another equal phrase. Coverage by multiple edits counts as full replacement.
- Attachment (`range` or null), historical range edits (`touched`), document
  text staleness relative to the source, and `resolved` are distinct concepts.
  Edits outside the range can change document text without touching its content.
- Retain the original source version, full seen text, and original range.
  The original quote is recoverable by slicing that source; detached anchors
  do not reattach automatically.
- Undo restores the prior annotation snapshot as well as inverted text edits.
  It rejects if either current text or annotations differ from the receipt.
  Undo is a new write with a new concurrency token, not a rewind of that token.

Use deterministic mapping while the change history is known. Keep quote/context
and historical text useful for recovery and explanation, not as the default
replacement for known edit mappings. Do not silently relocate a deleted quote
to another equal phrase. Preserve evidence when an annotation becomes detached
or requires review.

### Accepted changes and search semantics

- Normalize initial/inserted text and search literals from CRLF or CR to LF.
  Offsets always refer to the already-normalized original document. Reject
  lone surrogates and offsets inside a surrogate pair; combining sequences
  remain addressable by code units, not grapheme clusters.
- All replacements use original coordinates. Reject overlaps and coincident
  insertion starts. Adjacent changes follow CodeMirror's canonical change-set
  representation, not an unretained sequence of UI gestures.
- Editor transactions must contain exactly the expected base document, not
  merely one of the same length. Successful results carry accepted canonical
  changes and inverse text changes in a serializable receipt.
- Literal matching is case-sensitive, left-to-right, and non-overlapping within
  the one selected document. A result contains view/version, ranges, expected
  text, bounded context, exact total count, and `complete`/`limited` coverage.
  This small baseline scans all matches even when returning a limited prefix;
  it does not implement search cursors or a search index.
- `replaceMatch` requires explicit match selection and checks expected text.
  `replaceAll` requires complete, unchanged search results and an explicit
  positive expected count. Absent, ambiguous, stale, and incomplete results
  reject rather than silently selecting the first match.

### Persistence boundary

Stage 1 uses one dedicated `text-document` node, not passage nodes. Its `text`
field holds prose and its `annotations` text field holds the experimental JSON
anchor array. This private fixture schema is not the production annotation model.
Full seen text is duplicated per annotation for simple, self-contained evidence;
blob/history deduplication and manuscript-scale costs are not addressed.

`TextStore` reads the current view, computes a receipt, then submits text and
annotation fields together in one existing gateway batch. The gateway rechecks
turn ownership, branch, status, and expected version under its advisory lock.
A concurrent write between read and submission rejects instead of committing
the computed result. SQL failure rolls back both fields and the version.
After rejection, clients explicitly re-read acknowledged state; no optimistic
UI state manager or automatic retry is implemented.

This reuses the gateway's cooperating-writer and idle-dedicated-connection
requirements. Direct SQL or metadata writes bypassing that protocol are
unsupported. The baseline uses the gateway's full small-graph inspection for
reads; it is not an optimized scoped document loader.

### Demonstration and success criteria

Use one logical document containing paragraphs, repeated phrases, Unicode,
and range annotations. Newlines are text at this stage, not storage boundaries.

1. Apply equivalent editor changes and agent replacements; verify identical
   text, annotation outcomes, and atomicity.
2. Search and replace within and across newlines. Distinguish no match,
   ambiguous matches, incomplete search results, and stale matches.
3. Test boundary insertions, partial/whole annotated-range deletion, replacement,
   Unicode, and repeated quotes. Assert explicit attachment/staleness outcomes.
4. Reject stale, overlapping, and invalid edits. Inject a persistence failure
   through the simple adapter; text, annotations, and the state version must
   roll back together. Verify resynchronization from acknowledged state.
5. Compare range edits with a small search/replace scenario and, if justified,
   a patch adapter. Document what the agent must read and specify reliably.

Do not silently expand this experiment to resolve the production passage model.

### Findings and limits

- Equivalent headless editor transactions and agent-style replacements produce
  identical logical text and anchor outcomes, including edits/annotations
  spanning newlines. No live agent/model was involved in this verification.
- Known changes permit deterministic position mapping without searching for
  quotes. Correct mapping still requires an explicit deletion/boundary policy;
  it cannot decide whether a note's meaning remains appropriate.
- Net-identical text is not necessarily a no-op for annotations. Replacing an
  entire quote with equal text detaches it under the selected policy.
- Inverse text changes alone leave detached anchors detached. Local receipts
  restore prior annotation state and can be serialized, but they are not a
  durable undo stack, operation log, or general history protocol. They may
  contain full text snapshots and should not be treated as cheap at scale.
- Live tests verify rollback after the text update when an annotation SQL
  constraint fails, stale/concurrent requests, resolution, ownership, fresh
  undo versions, and saved data across restart. The demo also restarts.
- Passage identity, split/join storage mapping, repeated shared-node
  appearances, full editor UI, model usability, and performance remain untested.

## Scope and next decisions

Do not build a complete SPA, collaborative editor/CRDT, general fuzzy patch
engine, or production annotation library. Evaluate undo and range mapping only
as needed to establish identity and annotation semantics; history retention and
turn-level undo remain separate design questions.

The next experiment is [Graph history and blame](../graph-history/README.md):
verify scoped history and recursive historical queries before measuring latency.
Model access is not required for that work.

Record measured behavior and unresolved policy choices here. If adopted,
reconcile design sections 5.5, 7.3, 10, and 13 rather than silently changing the
production model. Summarize findings and the next direction in the
[spike journal](../README.md#storage-and-editing-journal).

## Appendix: potential future text-storage and passage experiments

### Why the original stage 2 is deferred

The primary concern was historical storage growth from small changes to large
scene text, not an established need for user-visible passage identities. An
isolated synthetic Dolt 2.8.0 experiment used 20 distinct 10 KiB ASCII scenes,
100 edits per scene, and one whole-value text update per edit:

| Workload | Dolt commits | Additional storage after explicit GC |
|---|---:|---:|
| Ten-character replacements | 2,000 | 10.3 MiB |
| Ten-character insertions | 2,000 | 14.1 MiB |
| Replacements grouped into 20-edit rounds | 100 | 2.9 MiB |

These are sums of storage-file lengths, including tree/index/commit metadata,
not actual Hamlet measurements or a decomposition of compression versus sharing.
The experiment verified final values, commit counts, and initial-revision reads
before final GC; ordinary GC retains reachable history. Logs and annotation
source snapshots were excluded. The temporary harness/databases were not
retained, so these observations are context, not a reproducible benchmark shipped
with this spike.

Human-paced author/agent turns further reduce urgency: 2,000 hours at two
minutes per complete exchange is 60,000 turns. A linear extrapolation of the
one-small-scene-edit/one-commit cases gives roughly 0.30-0.41 GiB of added
storage; 120,000 turns gives 0.60-0.83 GiB. These are not bounds or predictions:
multi-scene rewrites, larger scenes, retained branches, and annotation evidence
can change costs substantially.

Keep whole-scene text as the experimental baseline. Revisit when measured
storage, backup, or history-query costs become unacceptable, or a concrete
product requirement calls for semantic passages. Logical text identity and
annotation coordinates should remain independent of physical chunk boundaries.
No production design decision is adopted here.

### Hidden physical storage optimization

Compare whole values with content-addressed chunks or immutable bases plus
exact patches/checkpoints only if justified by measurement. Include manifest
and hash overhead, reconstruction latency, retained history, and annotation
evidence. Such an adapter need not introduce user-visible passage identities.

### Semantic passage adapter (original stage 2 idea)

Map the accepted logical document and changes onto passage nodes without
changing the core range-editing interface, only if independent passage identity
has a demonstrated product benefit. This is distinct from hidden storage chunks.

- Record how view segments map to node, text field, and reference occurrence,
  including synthetic paragraph separators. Specify immediate versus deeper
  hierarchy traversal rather than flattening arbitrary references.
- Choose which id survives a split or join and which passages get fresh ids.
  Preserve unaffected passage ids even when equal paragraphs occur elsewhere.
  Keep passage identity separate from text-content hashes.
- Decide how cross-passage annotations are stored: view anchors, passage-local
  segments, or another explicit representation.
- Define shared-content behavior. Editing a shared node affects every reference;
  a local independent copy must be explicit. Detect incompatible edits to
  repeated appearances of the same text node within one batch.

### Demonstration and success criteria

1. Re-run the stage 1 editor/agent scenarios through the passage adapter and
   verify equivalent logical text and annotation outcomes.
2. Search, replace, and annotate across passage boundaries. Test edits that
   add or remove a synthetic separator.
3. Split, join, insert, delete, and move passages. Assert the selected identity
   and anchor policies, including local undo and repeated paragraph content.
4. Test shared-node edits and any supported local-copy workflow without treating
   displayed occurrences as accidentally independent content.
5. Fail persistence after earlier writes; passage structure, prose, annotations,
   and the version must roll back together.

