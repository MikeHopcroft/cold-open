# Graph representation and navigation

**Status: planned experiment; no implementation yet.**

Explore bounded, LLM-readable representations of graph fragments, outlines,
deep subtrees/subgraphs, and graph diffs. Compare structured data with compact
text and a hybrid without confusing absent content with content not returned.

Build on [Semantic operations](../semantic-operations/README.md) and coordinate
prose-view conventions with
[Text editing and annotation tracking](../text-editing-annotations/README.md).
The [design's Graph API](../../docs/design.md#13-graph-api-shared-by-client-and-agent)
is context, not a commitment to a particular tool-output format.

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

- Identify source/target revisions and the compared scope.
- Show before/after values and distinguish moves, copies, occurrence removal,
  and node deletion using stable identities.
- Include bounded structural context and useful prose-level diffs rather than
  forcing the reader to interpret escaped full-string replacements.
- Treat moves into/out of a selected subtree explicitly; a node leaving the
  fragment is not necessarily deleted from the project.
- Apply the same coverage and continuation rules to omitted changes, context,
  and long prose. An incomplete diff is not evidence that no other changes exist.
- Separate observed differences from recorded semantic intent. The current
  gateway does not retain a durable operation log; do not claim historical
  before/after states uniquely recover the original command sequence.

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
   crossing a deep-fragment boundary and paginated/limited diffs.
6. Prepare reproducible reader/LLM tasks: identify affected references, explain
   a change, or select the correct semantic edit target. Score correctness,
   especially false claims of absence/completeness, not just visual appeal.
7. Compare output size and navigation round trips. Measure tokens with a named
   tokenizer/model if available; otherwise label character/byte counts honestly.
   Report actual LLM evaluation separately from deterministic format tests.

## Scope and next decisions

Start with a local read/render API, deterministic tests, and an assertion-backed
demo. A full agent loop, new search infrastructure, production authorization,
and a universal editable text format for the graph are not prerequisites.
Search may initially use literal matching over the synthetic fixture.

If live LLM evaluation is undertaken, use an explicitly configured permitted
integration and synthetic content; do not make model access a dependency of
the local format tests. Record results here and summarize the next direction
in the [spike journal](../README.md#storage-and-editing-journal). Reconcile adopted
contracts with design sections 10, 12, and 13 only after the experiment.
