# Graph representation and navigation

**Status: local read/comparison baseline implemented and deterministically tested.
Live reader/LLM evaluation and production integration remain pending.**

For a concrete introduction, see the [worked-example walkthrough](WALKTHROUGH.md):
the synthetic play before/after editing, actual agent payloads for each encoding,
and the shared comparison/client text-diff data.

Explore bounded, LLM-readable representations of graph fragments, outlines,
deep subtrees/subgraphs, and graph diffs. Establish one structured comparison
contract for both client rendering and agent-facing output. Compare compact
text, structured data, and a hybrid without confusing absence with omission.

Build on [Semantic operations](../semantic-operations/README.md) and coordinate
prose-view conventions with
[Text editing and annotation tracking](../text-editing-annotations/README.md).
The [design's Graph API](../../docs/design.md#13-graph-api-shared-by-client-and-agent)
is context, not a commitment to a particular tool-output format.

## Running the local experiment

Requires Node >=22.18.0. No Dolt server, credentials, Azure integration, or model
access is needed. From the repository root on Windows:

```powershell
npm.cmd --prefix spikes\graph-representation install
npm.cmd --prefix spikes\graph-representation test
npm.cmd --prefix spikes\graph-representation run demo
```

The test command typechecks first; **18 tests passed**. The assertion-backed
demo prints the actual agent serialization and reproducible size measurements.
It operates on synthetic content and does not change a database.

## Implemented contract

- [read.ts](read.ts) constructs an immutable-by-API snapshot from the existing
  normalized node/entry model. Its revision hashes the supplied version, root,
  and deterministic content: reusing a working-version label cannot silently
  reuse cursors for different content. Returned rows/images are copies.
- `tree` supports node selection or a validated hierarchy occurrence path,
  relative depth, selected fields, bounded selected-path breadcrumbs, multiple
  roots, and explicit followed reference fields. Hierarchy-only is the default.
  Visits preserve occurrence ids and paths; shared content expands once, and
  shared, cycle, missing, external, and depth-limited cases are distinguished.
- `project` reads selected fields; `list` pages an individual ordered list;
  `search` produces case-sensitive, nonoverlapping literal matches over a
  hierarchy subtree. Search matches are not presented as children. List
  projections expose counts and separate-collection handles, never pretend
  that an unexpanded list is empty.
- `text` reads a full string/text value or an explicitly marked UTF-16 slice
  through a revision-bound entry handle. Previews disclose their length and
  completeness; previews, snippets, and slice boundaries preserve surrogate
  pairs. Search rejects literals containing unpaired surrogates.
- Every paged response contains `query`, `revisions`, `collection`, `selection`,
  `items`, and `coverage: { state, total, next }`. Cursors bind revision(s),
  selection, projection, and deterministic ordering. Page size and byte budget
  may change during continuation. Offset cursors are not security capabilities.
  Continuing an old snapshot works; using its cursor on an edited snapshot fails.
- Byte limits cover the whole serialized JSON response, including metadata and
  continuation. Items are never partially emitted. If even the envelope or one
  complete item cannot fit, the call throws an explicit refinement/budget error.
  A budget-cut page carries a usable cursor, not a sliced JSON string.

[compare.ts](compare.ts) computes one serializable **net endpoint comparison**.
Choose explicit node ids or subtree membership fixed at before, fixed at after,
or their union. An explicit incoming-hierarchy-reference flag determines whether
outside owners' occurrences pointing into the selection participate.

The page exposes both revisions and the scope/membership policy. Its facts are:

| Fact | Returned evidence |
|---|---|
| Node | Added, removed, or kind changed; before/after identity and historical label. |
| Entry | Stable id, field/occurrence role, typed before/after value, owner/key and historical label. |
| Order | Before/after occurrence-id order previews and revision-bound list handles for the rest. |
| Prose | Typed bounded previews and before/after text handles, not escaped patch paths to interpret. |

Both endpoint locations remain available when an occurrence crosses the selected
subtree boundary. An occurrence disappearing does not imply its target node was
deleted. A new reference is only reported as added, not as proof of a copy source.
Order changes are not translated into an invented sequence of move commands.
Position-key maintenance with unchanged logical order produces no author-facing
change. Equal endpoints say nothing about intermediate annotation-affecting edits.
Full text is compared even when a change is beyond an identical preview.

[render.ts](render.ts) provides independent consumers of those same facts:

- The client adapter groups structural changes and prose pairs, preserving
  coverage, historical locations, and pinned handles. `openTextPair` supplies
  before/after strings for a text-diff component; larger text requires explicit
  slice reads. This is a headless adapter, not an installed graphical diff view.
- The agent adapter emits a generated envelope and JSON-quoted fact lines.
  Stored values remain data, not generated explanatory prose. It checks its
  own complete rendered byte size and rejects oversized output; callers must
  request a smaller page rather than assume the JSON cap includes adapter text.
- Compact JSON and a hybrid structured-data-plus-guidance envelope are measured
  alongside that JSON-lines text form. No custom terse graph grammar or
  natural-language summarizer has been selected.

## Observed results

[fixture.ts](fixture.ts) starts with 31 nodes and 74 entries, including a shared
beat, repeated values/references, a non-hierarchy cycle, long prose and a
25-item child list. Endpoints include a prose edit/key rename, title change,
cross-subtree occurrence relocation, new reference, reorder and node deletion.
Tests add missing targets, Unicode boundaries, new nodes/kind changes, long
text changes beyond the preview, net-zero endpoints and position maintenance.

[demo.ts](demo.ts) performs outline -> literal match -> selected deep subtree ->
prose slice, then presents one comparison through both adapters:

| Measurement | Result |
|---|---:|
| Navigation logical reads | 4 |
| Outline / search / deep fragment / prose slice | 5,291 / 601 / 3,845 / 178 bytes |
| Navigation total / normalized full snapshot | 9,915 / 12,614 bytes |
| Comparison facts | 10 |
| Structured JSON | 5,609 bytes |
| Agent JSON-lines text | 5,699 bytes |
| Hybrid envelope | 5,703 bytes |
| Raw normalized-JSON patch | 11 operations; 860 bytes |
| Opened before/after prose pair | 158 bytes |

These are actual UTF-8 bytes; character counts happen to equal bytes for the
ASCII demo. They are **not token counts, network round trips or latency results**.
The navigation path is scripted using known hierarchy handles, not discovered
by an LLM; the four logical reads exclude comparison and text-pair retrieval.
The read layer already holds the full snapshot in memory.

The raw patch uses deterministic **id-keyed** normalized JSON, not a deliberately
noisy positional array baseline. It is substantially smaller here, but lacks
historical labels, semantic grouping, revision-bound lazy reads and coverage.
Consumers would have to infer those separately. Position maintenance generates
raw patch operations while the identity-aware result stays empty. This does
not establish that structured facts are always worth their size overhead.

**Learning:** One comparison can serve both consumers without parsing each
other's output or recovering meaning from JSON patch strings. Coverage,
occurrence identity and pinned lazy reads are necessary parts of that contract,
not incidental renderer details. The current text/hybrid wrappers do not reduce
size, and these deterministic checks establish no model-comprehension advantage.

### Reproducible reader tasks, not yet LLM-scored

Use the demo's fixed before/after fixtures and identical budgets across formats:

| Task | Expected evidence / forbidden inference |
|---|---|
| Find the old door sentence | `arrival-body`, before revision, literal `Fog at the door.`; not the later prose. |
| Locate the relocated shared beat occurrence | `arrival-shared`: Arrival -> Discovery; target `shared` still exists. |
| Explain the added reference | `new-reference` targets `shared`; cannot identify an original copy command/source. |
| Explain the prose and title changes | `arrival-body` changed value and key; `arrival-title` changed value, not key. |
| Explain the removed beat | `doomed` is absent after; its old label is `An old note`. |
| Explain the long list order | Preview is limited; retrieve both pinned lists before claiming full order. |
| Refine a bounded outline | A depth-limited or paged result cannot establish that omitted descendants are absent. |

Tests check those underlying facts and adapters, not whether a model answers
these prompts correctly. Future evaluation needs repeated fresh conversations,
held-out fixtures and explicitly configured permitted model access.

## Limits and next step

This is a small local representation experiment, not a production Graph API.
Search, traversal, comparison and exact totals materialize results before
paging, with repeated scans. Output bytes are bounded; server CPU, memory and
time are not. Snapshot retention/handle resolution is in-process; no durable
historical-read service, authorization, expiry or authenticated cursor exists.
Diagnostic reads permit missing targets/cycles and are not write validation.

Traversal uses first-visit content expansion across all selected roots. A later
shared occurrence does not get a fresh depth allowance; select it in another
query to expand further. Breadcrumbs describe the selected hierarchy path,
not all parents. Following non-hierarchy fields can produce traversal paths
that are not valid hierarchy-selection paths; their node read handles remain
usable for refinement.

Next, review the contract/verbosity tradeoff, then evaluate the fixed reader
tasks when model access is available before choosing an agent notation. Integrate
with real snapshot retention and measure larger data only if the contract is
useful. No production design was adopted, no new passage identity was added,
and no affected Dolt native-history query or fixed-version build was needed.

The remaining sections preserve the broader experiment questions and evaluation
agenda; they are not claims that live agent evaluation has occurred.

## Motivation and questions

Storage and mutation correctness do not establish that an agent can discover
the relevant content or understand a change within a limited context window.
The experiment must evaluate selection and navigation as well as serialization.

- Which representations let a reader distinguish node identity, occurrence
  identity, hierarchy, and other references accurately?
- Can an agent navigate from a compact outline or search result to a subtree
  deep in the graph without first receiving the entire project?
- Can paging, projection, and budget limits be explicit without overwhelming
  the useful content?
- Which graph/prose diff information helps an agent explain changes and choose
  correct editing operations?
- Can a client render structural and text changes from the same comparison
  result without parsing an agent summary or reconstructing semantics from
  a JSON patch?

## Read operations and selection

Explore a small read vocabulary analogous to familiar codebase tools:

| Familiar operation | Graph equivalent |
|---|---|
| `ls` | Immediate child occurrences and selected compact fields. |
| `tree` | A hierarchy outline to a specified depth. |
| `grep` | Matching nodes/text, snippets, and optional ancestor context. |
| Read a file | Selected node fields or a defined prose view. |
| Read a nested directory | A subtree rooted at a selected node or occurrence deep in the hierarchy. |
| Inspect related objects | A bounded subgraph following explicitly selected reference fields. |

Specify scope, field selection, ordering, revision/version, and budgets for
each request. An outline follows hierarchy edges by default, not every graph
reference. Following other references requires an explicit policy and bound.

### Deep subtrees and DAG context

Returning only the top of the project is insufficient. Support selecting a
root well below it, with depth measured relative to that selected root.

- Distinguish selecting a node's content from selecting a particular occurrence
  or path through the hierarchy. A shared node has no single universal parent.
- Return enough root/context metadata to locate the fragment: selected node,
  occurrence/path when applicable, and revision. Offer bounded breadcrumbs or
  ancestor context without requiring the whole ancestor subtree.
- Distinguish selected-path ancestors from all incoming references. Reporting
  one breadcrumb must not claim it is the node's only location.
- For multiple selected roots, preserve occurrences and deduplicate content
  deliberately; do not make shared nodes look like independent copies.
- Mark references crossing the fragment boundary, repeated expansion, and
  cycle/back references separately from missing targets.
- Apply the same paging, depth, field, and budget rules inside a deep fragment
  as at the project root. Included ancestors are context, not proof that their
  other descendants were returned.

## Representation candidates

Compare the same selected information in two or three forms:

1. Normalized JSON with explicit nodes, occurrences, references, and coverage.
2. Compact textual notation with readable labels and stable identity handles.
3. A hybrid structured result with concise prose summaries/diffs.

Use typed serializable objects as the internal read contract. Render the
model-facing form deliberately in a tool adapter; a live JavaScript object is
not itself the model's input. Record the actual adapter serialization when
evaluating tool output. Wrapping a textual graph in `{ text: ... }` is not
equivalent to exposing its structure.

Keep stored prose distinguishable from generated labels and summaries.
Preserve string/text distinctions when needed for editing. A projection may
omit data, but its representation must faithfully describe what was returned.
Do not assume JSON or prose is inherently superior for every task.

## Large results: paging and structural projection

These are independent dimensions:

- **Paging** continues a result set with the same query and ordering.
- **Projection** intentionally limits depth, fields, or followed edge types.
- **Budget cutoff** stops output before the requested scope has been exhausted.

### Cursor contract

Bind a cursor to scope/query, ordering, projection, and a consistent revision
or working-state version. Compare stable snapshot continuation with explicit
cursor invalidation after working-state edits. Never silently mix versions
across pages. Diff cursors bind both source and target revisions.

Test long child lists, search results, deep traversal, and diff pages. Define
whether continuations resume a whole traversal or one specific list; expose
which collection is being continued. Verify no skipped or duplicated
occurrences when collecting all pages of a fixed result.

Do not return a continuation token unless it can actually resume the omitted
work. Make an invalid/expired cursor an explicit error. Exact totals are
optional when expensive or unknown.

### Coverage and absence

Do not overload an empty list or a missing JSON property. Report coverage at
the relevant node, field, child list, text slice, or result-set level:

| Condition | Required meaning |
|---|---|
| Complete | All data requested for that scope/component was returned. |
| Paged | More results exist in that collection, with a usable continuation. |
| Omitted by projection | Content was not expanded/requested, such as a depth-limited child list. |
| Budget cutoff | The requested traversal/output stopped early; identify the remaining frontier or refinement needed. |
| External reference | The target lies outside the returned fragment; it is not thereby missing from the graph. |
| Not found / absent field | Actual absence was established at the specified revision. |

For example, `items: []` with `coverage: "complete"` means an examined list is
empty. The same array with `coverage: "omitted", reason: "depth-limit"` means
its contents were not returned. An absent field is a separate condition, and
an existing empty list differs from no field at all.

An unrequested field is unknown to the recipient, not absent. Unknown counts
must not become zero. Search output represents matches, not a complete list
of children. Filtering and unexpanded shared references need explicit labels.

Return structurally valid bounded output, not raw character-slicing of JSON or
unmarked prose truncation. Preserve coverage metadata within the budget.
Define what happens when even the minimal envelope cannot fit. A recipient must
be able to request more detail or recognize that the response is incomplete.

## Graph and prose diffs

### Shared comparison contract, separate renderers

```text
Before/after graph revisions
             |
Structured identity-aware comparison
             |
             +-- Client: structural change views + text-diff renderer
             |
             +-- Agent: bounded text/JSON explanation and navigation
```

The API returns a serializable comparison read model, not an already rendered
agent answer. Both consumers use the same facts, identities, and coverage.
The client must not parse agent prose, and the agent need not receive a
client-specific visual component model.

Start with the net difference between two revisions, suitable for the
beginning-of-turn "What changed?" overview. Do not require a durable operation
log or expose every intermediate edit to produce that comparison. Also support
the same contract for a scoped historical comparison.

Investigate this minimum information, refining the exact schema in tests:

| Component | Data the comparison must make available |
|---|---|
| Envelope | Before/after revision or snapshot identities, scope/membership policy, coverage, and continuation. |
| Nodes | Stable node ids and additions/removals, distinguished from references appearing/disappearing. |
| Fields | Stable field/entry identity, typed before/after values, and old/new keys when identity proves a key change. |
| Occurrences | Stable occurrence and referenced-node ids; additions/removals and old/new owner/list locations. |
| Ordering | Before/after occurrence order, or equivalent bounded identity-based ordering differences with sufficient context. |
| Prose | Before/after text, or revision-bound retrieval handles, usable by a text-diff renderer without parsing escaped JSON patch strings. |
| Context | Bounded labels, ancestors/locations, and navigation targets at the appropriate historical/current revision. |

Distinguish absent values from present null/empty values and from values not
loaded into this comparison. Long text and context may be lazy, but retrieval
handles must pin the same revisions and carry explicit coverage.

The client should be able to group changes into structural and prose sections,
identify added/removed/moved occurrences, show shared content once with location
context, and open the correct before/after node or prose view. Deleted-node
labels and old locations cannot depend solely on looking up the current graph.
Evaluate before/after text integration with a CodeMirror-based diff view or
an equivalent small renderer adapter; a full SPA is not required.

The agent renderer may express those same differences as concise prose,
compact notation, or JSON. Separate generated explanations from stored text
and preserve identity handles for follow-up reads or edits.

### Observed differences versus original intent

Separate three responsibilities:

- **Edit processing:** apply precise changes, preserve identities, and map
  annotations while those changes are known.
- **Revision comparison:** describe the net result at two endpoints.
- **Operation history:** retain the actual commands and their sequence, only
  if a separate requirement justifies it.

An intermediate edit/move that is later undone may leave no net content diff.
Annotation processing must still be correct; an empty endpoint comparison does
not prove that no editing took place. Its anchor mapping is not reconstructed
from the presentation diff.

Stable identities support useful observations: the same occurrence under a
different owner changed location; the same field id under a different key
changed keys. But do not overclaim intent:

- A new occurrence referencing an existing node might result from copying or
  inserting a reference. Without provenance, do not assert which command ran
  or invent its copy source.
- A final list permutation may have several equally valid move explanations.
  Return order differences or label a derived move explanation as such, rather
  than claim it is the user's original action.
- A title change is a value change, distinct from renaming its field key.
- Ignore position-key maintenance that leaves logical order unchanged; raw
  storage changes need not all become author-facing changes.

The current gateway has no durable semantic operation log. The comparison is
neither a replayable command stream nor the write API's operation vocabulary.
Do not introduce event sourcing merely to render "What changed?".

### Scope, completeness, and JSON-patch baseline

Treat moves into/out of a selected subtree explicitly; leaving the fragment is
not necessarily project-wide deletion. State subtree membership policy and
include necessary before/after locations even when one side is outside scope.
Apply coverage and continuation rules to omitted changes, list context, and
long prose. An incomplete diff is not evidence that nothing else changed.

Keep a patch on deterministic serialized JSON as a debugging/comparison
baseline. Measure whether it obscures identity, ordering, shared content,
long prose, or fragment boundaries. Do not make either consumer reconstruct
the structured comparison by interpreting that patch. Annotation correctness
remains an editing-platform obligation regardless of presentation format.

## Demonstration and success criteria

Use synthetic fixtures with deep hierarchy, shared nodes, repeated reference
occurrences, non-hierarchy cycles, long lists/prose, and known graph edits.

1. Render equivalent fragments in each candidate format. Verify stable
   identities, edge kinds, ordering, and equivalent projection/coverage data.
2. Navigate outline -> match -> deep subtree -> selected prose without loading
   the full graph. Exercise multiple paths to shared content and context limits.
3. Distinguish empty, absent, unrequested, depth-omitted, budget-cut, external,
   and repeated/cyclic references through explicit assertions.
4. Collect all pages at a fixed revision and compare against an unpaged result.
   Change working state between pages; verify the chosen consistency policy.
5. Explain and locate a move, copy, deletion, and text edit. Include changes
   crossing a deep-fragment boundary and paginated/limited diffs. Distinguish
   fixture-known commands from what the endpoint comparison can actually prove.
6. Prepare reproducible reader/LLM tasks: identify affected references, explain
   a change, or select the correct semantic edit target. Score correctness,
   especially false claims of absence/completeness, not just visual appeal.
7. Compare output size and navigation round trips. Measure tokens with a named
   tokenizer/model if available; otherwise label character/byte counts honestly.
   Report actual LLM evaluation separately from deterministic format tests.
8. Feed one comparison into both a minimal client renderer/adapter and an agent
   renderer. Assert equivalent facts, before/after navigation, historical labels,
   typed field changes, structural grouping, and prose retrieval without either
   consumer parsing the other's presentation. Document the resulting API shape.
9. Test ambiguous reorder/copy provenance, field-key versus title changes,
   net-zero intermediate edits, and position-key-only maintenance. Verify that
   the displayed net diff makes no unsupported claims about original operations.
10. Compare the shared result with the raw serialized-JSON patch baseline.
    Record what the client and agent must infer and any incorrect absence,
    move/copy, or deletion conclusions.

For optional agent evaluation, separate fixed-input interpretation tasks from
multi-step navigation/editing tasks. Use fresh conversations, identical task
fixtures and budgets across formats, and repeated runs. Grade known facts,
requested final graph state, and forbidden changes with deterministic checks
where possible; accept equivalent valid tool sequences. Use human or model
judgment for explanation quality only as a supplement. Keep held-out cases
separate from examples used to tune prompts and representations.

## Scope and next decisions

Start with a local read/comparison API, deterministic tests, minimal client and
agent renderers, and an assertion-backed demo. A full SPA or agent loop, new
search infrastructure, production authorization, permanent operation log, and
universal editable text format for the graph are not prerequisites. Search may
initially use literal matching over the synthetic fixture.

If live LLM evaluation is undertaken, use an explicitly configured permitted
integration and synthetic content; do not make model access a dependency of
the local format tests. Record results here and summarize the next direction
in the [spike journal](../README.md#storage-and-editing-journal). Reconcile adopted
contracts with design sections 10, 12, and 13 only after the experiment.
