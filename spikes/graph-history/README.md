# Graph history and blame

**Status: planned experiment; no implementation yet.**

Investigate the feasibility and latency of Git-like history and blame for a
single node, an explicit list of nodes, or a subtree rooted deep in the graph.
Test Dolt history/diff queries and recursive CTEs against known changes before
relying on them for an application or agent history tool.

Build on [Dolt story tree](../dolt-story-tree/README.md) and the stable identities
from [Semantic operations](../semantic-operations/README.md). The design's
[history query proposal](../../docs/design.md#114-history-and-diff-queries) and
[validation plan](../../docs/design.md#15-risks-open-questions-and-validation-plan)
motivate this experiment; their query assumptions are not verified findings.
Use [Graph representation and navigation](../graph-representation/README.md)
for eventual presentation conventions, without making its implementation a
prerequisite for query correctness or measurement.

## Questions

- Can we accurately list commits that changed selected graph content without
  scanning every full story snapshot in application code?
- Can recursive CTEs select hierarchy descendants at a specified revision and
  combine usefully with history/diff queries?
- Do filters actually reduce history traversal/work, or only the returned rows?
- What can native Dolt facilities attribute directly, and what needs an
  application-level history walk or text-diff algorithm?
- What latency and resource costs appear as graph size, history length, scope
  size, and hierarchy depth increase?

## Define history scope before querying

Git's file history is a useful analogy, not a complete graph contract.
Distinguish these queries:

| Scope | Meaning to test |
|---|---|
| Single node | Changes to the node row and its owned fields/list occurrences. |
| Explicit node list | Deduplicated history of fixed supplied node ids, including deleted nodes. |
| Fixed subtree membership | Resolve descendants at a selected revision, then follow that fixed set of ids through history. |
| Historical subtree membership | Consider membership at each compared revision, including entries, exits, and changes while in scope. |

Start with single-node and fixed-list history. Then test fixed subtree
membership before the more expensive historical-membership variant.
Return the chosen policy with the result; do not label them all simply
"subtree history".

Follow `children` for hierarchy scope, not every reference. Shared descendants
are deduplicated as content, but their occurrence/edge changes remain visible.
Distinguish editing a node from moving a reference to it: an incoming occurrence
belongs to its parent, so content-only node history need not include relocation.
Offer relocation/reference history as an explicit query policy, not an
accidental side effect of filtering by current owner.

For membership changes, inspect before/after owners and the appropriate union
of scope ids. A node leaving a subtree is not necessarily deleted. An absent
root at a revision must be reported, not converted silently to an empty subtree.
An explicit historical node-id query must still work when that node is deleted
at the selected tip.

## Candidate query strategies

Probe rather than assume support or useful performance:

1. Filter `dolt_history_node` / `dolt_history_entry` by stable identities, and
   join commit metadata as appropriate. Establish whether rows represent changes,
   snapshots, or another history view; grouping returned rows by commit alone
   may not implement the desired change history.
2. Traverse reachable commits and compare parent/child revisions with
   `dolt_diff`, filtering both old and new identity/owner columns. Include node
   creation/deletion, entry removal, and field/occurrence changes.
3. Resolve a subtree using a recursive CTE at an explicit revision, then join
   the selected ids to candidate history/diff queries where supported.
4. Compare a bounded application-side commit walk and adjacency traversal with
   the SQL strategies. Document any native history/blame facilities discovered,
   their exact semantics, and gaps before adding a custom algorithm.

Verify recursive queries against both `node` and `entry` from the same
revision. Probe commit-hash revisions, revision-qualified databases, and branch
names containing `/`. Test parameterization and CTE composition with system
tables/functions separately; ordinary recursive SELECT support does not prove
every historical combination works.

Use deduplicated ids for reachability and explicit cycle/visit handling.
Depth/path columns can defeat id-level deduplication, so do not assume one
recursive query can also enumerate every path safely. Test deep hierarchy and
shared descendants without unbounded path expansion.

## Commit traversal and result contract

Pin a tip revision and include only the selected ancestry. Start with linear
history, then explicitly compare first-parent and all-parent traversal on a
small merge fixture. Define the baseline used for a merge's changes; do not
double-count a commit or attribute unrelated branch history.

Return commit hash, relevant parent/baseline, recorded author/time/message,
affected node/entry ids, and change kind. Treat uncommitted working-state
changes as a separate optional overlay, not fabricated commits. Commit author
metadata is recorded attribution, not proof of who performed each edit.

Page in a deterministic ancestry-aware order tied to tip, scope, and membership
policy. Do not order solely by timestamps or let a moving branch silently
change the next page. Report incomplete results or query limits explicitly.

## What does blame mean?

Evaluate these levels separately:

- **Row/field provenance:** the commit that last changed a current field value.
  Separate content changes from relocation or field-key changes on the same row.
- **Occurrence provenance:** creation and latest location/order change for a
  particular entry id. Copying an occurrence starts a new identity; it does not
  automatically inherit the source's provenance.
- **Text blame:** the commits responsible for current lines or ranges within a
  text field. A last-modified text row is not line-level blame.

Establish a correct row/field baseline first. For text blame, use a small fixture
with known line edits, insertions/deletions, repeated lines, and moves. Compare
available native support with a bounded backwards text-diff walk if needed.
Report algorithm and limits; do not claim perfect semantic authorship.
Passage splits/joins and cross-node text provenance depend on unresolved text
identity policies and may remain a documented follow-on.

## Correctness fixtures and success criteria

1. Script known commits: node/field creation, prose edit, unrelated edit, field
   rename, repeated-value insertion, occurrence reorder/move/copy, field removal,
   and node deletion. Assert exactly the expected history for each query scope,
   including unchanged commits that must not appear.
2. Put the selected root deep in a DAG and move a child into/out of its subtree.
   Assert fixed versus historical membership results, shared-node deduplication,
   and the distinction between relocation and content edits.
3. Compare SQL and application baselines against those expected commits and
   against each other. Include both node-table and entry-table changes.
4. Test recursive historical reads, slash-containing branches, deleted roots,
   and a small merge case. Record unsupported query shapes explicitly rather
   than silently switching strategies in the measured result.
5. Verify blame against the known row/value/text edits. Distinguish last
   location change from last content change and ambiguous text attribution.
6. Collect all pages of a fixed result and verify no missed/duplicated changes;
   reject or pin continuation when the requested tip would otherwise change.

## Performance experiment

Start with the small correctness fixture, then generate reproducible synthetic
stories and commit histories. Vary these independently where practical:

- Roughly 1k-5k nodes and 50k-100k entry rows, with recorded prose sizes.
- Histories of about 200 and 1,000 commits, mixing sparse edits, structural
  changes, and unrelated changes.
- Single-node, fixed lists (for example 10 and 100 ids), and small/large subtree
  scopes with both deep and wide hierarchy and shared descendants.
- First-page history, complete history, subtree resolution, and blame queries.

Record exact fixture parameters, Dolt/Node versions, hardware, query/plan,
sample counts, returned rows/bytes, SQL round trips, and p50/p95/max latency.
Separate fixture construction, warm-up, warm repeated reads, and genuinely cold
reads; do not label an ordinary repeat query cold. Measure available resource
metrics and explain what cannot be observed. Use query plans where supported
to investigate filter behavior rather than inferring it from a short response.

Compare correctness-equivalent strategies at identical revisions and scope.
Separate subtree-resolution time from history traversal and serialization.
Report whether work scales with selected changes or unrelated graph/history
size, and what happens as requested history depth increases.

Do not invent a production latency guarantee from a small fixture. Deliver
measured feasibility, bottlenecks, and a proposed interaction budget for review.
If direct queries are insufficient, outline evidence for caching or a derived
change index without implementing new infrastructure prematurely.

## Deliverables and boundaries

Provide a local TypeScript/SQL experiment, assertion-backed correctness tests,
repeatable benchmark commands, and measured findings in this README. No full
history UI, agent loop, production index, or generic DAG merge engine is needed.
Keep earlier spikes intact and use synthetic, non-sensitive history metadata.

If adopted, reconcile design sections 10-13 and 15 with the actual history and
blame contracts. Summarize findings and the next direction in the
[spike journal](../README.md#storage-and-editing-journal).
