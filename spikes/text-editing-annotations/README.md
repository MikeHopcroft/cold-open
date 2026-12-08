# Text editing and annotation tracking

**Status: planned experiment; no implementation yet.**

Explore semantic text search/editing operations for both a CodeMirror-based
editor and agent tools, backed by one precise change model. Determine how text
changes preserve passage identity and update annotations without guessing from
an entirely rewritten document.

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
- Can known changes preserve passage ids deterministically through local edits,
  splits, joins, and repeated paragraph content?
- Which annotation updates are mechanical position mapping, and which require
  an explicit attachment policy?
- Can agents locate and change text across passage boundaries without needing
  to manipulate the storage representation?

## Proposed architecture

```text
CodeMirror transaction       Agent search/replace or text patch
           \                  /
         Revision-bound text changes
                      |
       Passage and annotation mapping
                      |
        Atomic semantic-operation batch
```

Begin with a directly callable TypeScript API and headless tests using
CodeMirror's state/change facilities where useful. A complete editor UI,
network service, and live agent loop are not prerequisites.

### Text views and coordinates

- Identify a prose view, its version, and its scope, such as a scene presented
  as continuous prose. Record which view segments map to which node, text field,
  and reference occurrence. Synthetic paragraph separators also need a mapping.
- Specify whether the view includes only immediate passages or a deeper
  hierarchy; do not silently flatten arbitrary graph references.
- Define offsets as UTF-16 code units with a canonical newline convention
  compatible with [CodeMirror's document model](https://codemirror.net/docs/guide/#document-offsets).
  Test emoji, combining characters, and CRLF input. Do not equate offsets with
  user-perceived characters.
- Apply non-overlapping changes against the same original document/version.
  Insertions and deletions are range replacements. Reject stale versions,
  invalid ranges, and unsupported overlap instead of guessing coordinates.
- Passage/node identity and text-content hashes are distinct: a hash identifies
  a text version, not necessarily the logical passage across an edit.
- A shared node may appear in multiple occurrences. Editing its content affects
  all references; editing a local independent copy must be explicit. Define
  how a view handles repeated appearances of the same text node, including
  incompatible edits to two appearances within one batch.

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
permission. Define search ordering, scope, and matching across synthetic passage
separators. A patch must target a specified complete text view or bounded text
slice with sufficient base information; IDs, omission markers, and descriptive
graph envelopes are not editable prose.

Return the accepted new version and enough mapping/change information to update
the editor and explain agent edits. Reuse gateway ownership and serialization;
do not introduce a second independent writer protocol.

### Passage identity and annotation policy

Make these choices explicit through scenarios before adopting a policy:

- Which id survives a split or join, and which passages receive fresh ids?
  Unchanged passages should retain their ids, even when equal text occurs
  elsewhere. Determine what undo restores.
- How are annotations represented across multiple passages: view anchors,
  passage-local segments, or another explicit representation?
- Do insertions exactly at an annotation boundary belong inside or outside?
- What happens on partial deletion, complete deletion, replacement of the
  annotated text, passage split/join, and movement?
- Can an anchor remain positionally valid while its original meaning is no
  longer applicable? Keep position, attachment state, and text staleness distinct.

Use deterministic mapping while the change history is known. Keep quote/context
and historical text useful for recovery and explanation, not as the default
replacement for known edit mappings. Do not silently relocate a deleted quote
to another equal phrase. Preserve evidence when an annotation becomes detached
or requires review.

## Demonstration and success criteria

Use a small scene containing repeated phrases, multiple passages, shared text,
and annotations within and across passage boundaries.

1. Apply equivalent editor changes and agent replacements; verify identical
   stored prose, passage identities, annotation outcomes, and atomicity.
2. Search and replace text spanning passages. Distinguish no match, ambiguous
   matches, incomplete search results, and stale matches.
3. Split, join, insert, and delete paragraphs. Assert the chosen identity rules
   and preservation of unaffected passages, not merely final concatenated text.
4. Test boundary insertions, partial/whole annotated-range deletion, replacement,
   Unicode, and repeated quotes. Assert explicit attachment/staleness outcomes.
5. Test shared-node edits and any supported local-copy workflow without treating
   two displayed occurrences as independent content accidentally.
6. Reject stale, overlapping, and invalid edits. Inject a persistence failure;
   prose, passage structure, annotations, and the state version must roll back
   together. Verify editor resynchronization from acknowledged state.
7. Compare range edits with a small search/replace scenario and, if justified,
   a patch adapter. Document what the agent must read and specify reliably.

## Scope and next decisions

Do not build a complete SPA, collaborative editor/CRDT, general fuzzy patch
engine, or production annotation library. Evaluate undo and range mapping only
as needed to establish identity and annotation semantics; history retention and
turn-level undo remain separate design questions.

Record measured behavior and unresolved policy choices here. If adopted,
reconcile design sections 5.5, 7.3, 10, and 13 rather than silently changing the
production model. Summarize findings and the next direction in the
[spike journal](../README.md#storage-and-editing-journal).
