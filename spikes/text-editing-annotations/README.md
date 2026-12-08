# Text editing and annotation tracking

**Status: planned experiment; no implementation yet.**

Explore semantic text search/editing operations for both a CodeMirror-based
editor and agent tools, backed by one precise change model. First establish
range edits and annotation tracking on a logical text document; investigate
the relationship between that document and stored passages separately.

Build on [Semantic operations](../semantic-operations/README.md). The existing
[passage design](../../docs/design.md#55-prose-granularity-passages) and
[annotation design](../../docs/design.md#73-annotation-notes) contain relevant
open questions; this experiment does not adopt answers or change those contracts.
Coordinate read-view and revision conventions with
[Graph representation and navigation](../graph-representation/README.md).

## Motivation and questions

CodeMirror knows the ranges changed by an editing transaction. Agents often
express edits through search/replace or patches instead. Both should feed the
same accepted text changes, passage updates, and annotation transformations,
rather than implement separate notions of text identity.

- What is the smallest useful range-editing contract for both consumers?
- Which annotation updates are mechanical position mapping, and which require
  an explicit attachment policy?
- Later, can known changes preserve passage ids through splits/joins and let
  agents edit across passage boundaries without manipulating storage?

## Two stages

**Stage 1 is the immediate implementation scope and must stand on its own.**
Use one logical text document with a stable view identity and version. Do not
make paragraph boundaries or passage ids part of its core editing contract.
The editing document is a view, not necessarily one stored node.

**Stage 2 is a follow-on passage-storage adapter**, evaluated after stage 1.
It maps that same document/change model onto multiple passages. Passage
granularity, split/join identity, and cross-passage anchors are not prerequisites
for validating the editor/agent change model.

## Proposed architecture

```text
CodeMirror transaction       Agent search/replace or text patch
           \                  /
         Revision-bound text changes
                      |
       Text and annotation mapping
                      |
       Stage 1: simple document adapter
       Stage 2: passage-storage adapter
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

Names and exact signatures are experimental:

| Surface | Operation | Intended behavior |
|---|---|---|
| Editor/common core | `applyTextChanges(view, expectedVersion, changes)` | Apply precise range replacements atomically. |
| Agent discovery | `searchText(scope, query, options)` | Return revision-bound matches with context and explicit result coverage. |
| Agent edit | `replaceMatch(match, expectedText, replacement)` | Replace one identified match after verifying the base and expected text. |
| Agent edit | Explicit multi-match replacement | Require an explicit selection or expected match count; never silently replace an ambiguous first match. |
| Optional adapter | Apply a text patch to a prose view | Convert a validated patch to the same change model, not to arbitrary graph mutation. |
| Annotation | Create/resolve a range annotation | Capture anchors and what was seen; map existing anchors through accepted changes. |

Start with literal search. Treat fuzzy matching as discovery, not implicit write
permission. Define search ordering and scope in stage 1; add matching across
synthetic passage separators in stage 2. A patch must target a specified
complete text view or bounded text
slice with sufficient base information; IDs, omission markers, and descriptive
graph envelopes are not editable prose.

Return the accepted new version and enough mapping/change information to update
the editor and explain agent edits. Reuse gateway ownership and serialization;
do not introduce a second independent writer protocol.

### Annotation policy

Make these choices explicit through scenarios before adopting a policy:

- Do insertions exactly at an annotation boundary belong inside or outside?
- What happens on partial deletion, complete deletion, replacement of the
  annotated text, and multiple edits in one transaction?
- Can an anchor remain positionally valid while its original meaning is no
  longer applicable? Keep position, attachment state, and text staleness distinct.
- What does undo restore about the text and annotation anchors? Do not require
  a full turn-history/undo system to test local change inversion.

Use deterministic mapping while the change history is known. Keep quote/context
and historical text useful for recovery and explanation, not as the default
replacement for known edit mappings. Do not silently relocate a deleted quote
to another equal phrase. Preserve evidence when an annotation becomes detached
or requires review.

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

Record stage 1 findings before choosing the stage 2 representation. Do not
silently expand stage 1 to resolve the production passage model.

## Stage 2: passage-storage adapter

Map the accepted logical document and changes onto passage nodes without
changing the core range-editing interface.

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

## Scope and next decisions

Do not build a complete SPA, collaborative editor/CRDT, general fuzzy patch
engine, or production annotation library. Evaluate undo and range mapping only
as needed to establish identity and annotation semantics; history retention and
turn-level undo remain separate design questions.

Record measured behavior and unresolved policy choices here. If adopted,
reconcile design sections 5.5, 7.3, 10, and 13 rather than silently changing the
production model. Summarize findings and the next direction in the
[spike journal](../README.md#storage-and-editing-journal).
