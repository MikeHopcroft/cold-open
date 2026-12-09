# Graph history and blame

**Status: scoped history, row provenance, and set-based round-trip reduction
implemented. Text-line blame and real cold/remote performance remain deferred.
Not an adopted application architecture.**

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

## Run

Requires Node.js 22.18 or newer, npm, and Dolt on `PATH` or an absolute path
in `DOLT_BIN`. From the repository root in PowerShell:

```powershell
npm.cmd --prefix spikes\dolt-story-tree install
npm.cmd --prefix spikes\hydrate-immer-persist install
npm.cmd --prefix spikes\graph-history install
$env:DOLT_BIN = 'C:\tools\dolt\bin\dolt.exe'
npm.cmd --prefix spikes\graph-history test
npm.cmd --prefix spikes\graph-history run probe
npm.cmd --prefix spikes\graph-history run bench
npm.cmd --prefix spikes\graph-history run bench -- long
npm.cmd --prefix spikes\graph-history run bench -- wide
```

Omit the environment assignment if Dolt is on `PATH`. Installs use your
configured registry. Earlier spike dependencies are needed by reused helpers.
No application dependency, Azure/model access, or UI is required.

Each command creates an isolated database under a named OS temporary directory,
uses the earlier loopback server helper, stops only its owned server, and removes
its fixture in `finally`. These local servers use passwordless `root`.
Auto-GC is disabled by the reused helper; these are query experiments, not
retained-storage measurements. Failures print the server-log path before cleanup.

### Implementation and coverage

- [history.ts](history.ts): committed-revision pinning, ID-only recursive CTE,
  ancestry traversal, scoped parent/child diffs, independently read snapshot
  comparison, one-query native diff-table strategy, bounded scan pages, and
  stable-entry provenance.
- [fixture.ts](fixture.ts): scripted deep-root DAG with shared content, edits,
  repeated values, renames, occurrence moves/reorders/copies, removal/deletion.
- [history.test.ts](history.test.ts): live assertions against exact expected
  commits and both query strategies, plus slash branches, merges, working-state
  exclusion, an 80-node traversal-safety fixture, and cursor invalidation.
- [probe.ts](probe.ts): native query/schema/plan probes. An unsupported probe
  prints its error explicitly; it is not silently replaced by another strategy.
- [bench.ts](bench.ts): deterministic graph/history generation, expected-history
  assertions, warm measurements, SQL round trips, result counts/serialized sizes,
  MySQL protocol bytes, injected per-request waits, versions, hardware, and
  client RSS. JSON results go to standard output, alongside server lifecycle
  messages; measurement progress goes to standard error.

The public experimental entry points are `HistoryReader.prepare(request)`,
`page(prepared, options)`, `all(prepared, strategy)`, and
`provenance(prepared, entryId)`. `prepare` resolves the tip to a commit hash and
loads its ancestry. Scope selects explicit node IDs, a fixed subtree resolved
at a specified/default-tip revision, or membership recomputed at each comparison.
`includeIncomingChildren` explicitly includes hierarchy references targeting
selected nodes; it is off by default.

Each result carries commit hash, ordered parents, first-parent baseline, recorded
author/email/time/message, and before/after node/entry images with change flags.
`contentChanged` compares entry type/value/reference; `locationChanged` compares
owner/key/position. These are endpoint facts, not inferred original commands.
A raw position-key change is not proof of a user-intended reorder.

Pages default to 20 matching commits and at most 100 scanned commits. A sparse
page can be empty and still have `coverage: more` and a continuation cursor.
Cursors bind tip, scope, membership revision, ancestry, and incoming-reference
policy; a newly prepared moving branch rejects the old cursor. Retaining the
original prepared query continues its pinned history. This is a local prototype,
not an authenticated/persistent network cursor service.

`page(prepared, { strategy: 'set' })` opts into the native set-based strategy.
`all(prepared, 'set')` requests complete history in one SQL command; the default
remains the original `diff` baseline for comparison. No optimized call silently
falls back to per-commit SQL. See the round-trip findings below for preparation
cost, logical scan limits, and remaining remote-access limitations.

## Observed findings

Validated on Dolt 2.8.0 and Node.js 25.6.1:

- Recursive CTEs with `AS OF ?` work, including joins with native history and
  `DOLT_DIFF`. Both graph tables use the same revision. ID-only `UNION DISTINCT`
  deduplicates shared descendants and terminates the deliberately injected
  cycle probe; it does not enumerate occurrence paths or validate a graph.
- Commit hashes, slash-containing branch revisions, and revision-qualified
  databases with slash branch names work in the tested shapes.
- `dolt_history_entry` contains unchanged rows at subsequent commits. Grouping
  its rows by commit would falsely report unrelated commits as changes.
  An `EXPLAIN FORMAT=tree` probe shows owner/location index access for the
  owner-filtered history query, not evidence that unrelated commits are pruned.
- `DOLT_DIFF(parent, child, table)` correctly exposes both images of changes,
  including deletions and owner moves. Filtering both old and new owners is
  necessary. The independent snapshot strategy retrieves missing counterpart
  rows when an entry crosses the selected scope boundary.
- Content-only node history excludes incoming occurrence moves. Fixed subtree
  history includes edits to selected IDs while outside the subtree; historical
  membership excludes those edits and includes changes to temporary descendants.
  An absent selected root rejects; explicit IDs still find deleted-node history.
- First-parent traversal omits side-branch commits but includes their net effect
  at a merge. All-parent traversal visits each reachable commit once in
  child-before-parent order, with hash tie-breaking, not timestamp ordering.
  Both modes compare each visited commit to its **first parent**. Consequently,
  all-parent output can show a side change at its original commit and again in
  a merge's first-parent diff; this is not deduplicated edit attribution.
- Native `dolt_blame_entry AS OF ?` attributes the latest whole-row change.
  A field rename therefore changes row blame without changing text content.
  Our first-parent provenance walk separates latest row/content/location changes
  and creation, following entry identity even through previous outside owners.
  Neither result is line/range blame or proof of human authorship.

### Warm local measurements

One warm-up and three measured samples per case on Windows, AMD Ryzen 9 9900X,
using local loopback mysql2. With three samples, p95 is simply the maximum:
these are indicative measurements, not statistically strong tail estimates.
The host was not reserved exclusively for this experiment.

| Profile | Nodes | Entry rows | Edit commits | Total reachable commits |
|---|---:|---:|---:|---:|
| `default` | 1,000 | 52,000 | 200 | 203 |
| `long` | 1,000 | 52,000 | 1,000 | 1,003 |
| `wide` | 5,000 | 110,000 | 200 | 203 |

Each node has 50 (`wide`: 20) scalar fields, including one 1,065-byte ASCII
prose value; additional rows hold hierarchy headers/occurrences. The hierarchy
is eight-way with one shared descendant. Three reachable setup commits include
the initial database, the reused small fixture, and the generated graph.
Each edit changes one prose row: every fourth edit targets the measured leaf,
and others use a deterministic spread. This does not benchmark structural churn.
Construction took about 1.7/4.9/2.7 seconds respectively, outside query timings.

The table gives **p50 / p95 milliseconds**, using native parent/child diffs:

| Operation | `default` | `long` | `wide` |
|---|---:|---:|---:|
| Prepare single-node query | 2.7 / 2.7 | 8.2 / 10.1 | 2.9 / 3.0 |
| First page, single node | 32.8 / 34.0 | 39.4 / 44.9 | 35.4 / 37.2 |
| Complete single-node history | 222.6 / 229.8 | 983.5 / 995.0 | 297.1 / 301.7 |
| Complete 10-node history | 239.1 / 241.0 | 885.0 / 945.0 | 296.7 / 297.2 |
| Complete 100-node history | 299.7 / 306.9 | 1,131.9 / 1,137.1 | 347.2 / 350.4 |
| Resolve small subtree | 0.9 / 1.0 | 1.0 / 1.1 | 1.7 / 1.8 |
| First page, small subtree | 95.2 / 98.6 | 79.8 / 80.3 | 121.2 / 122.8 |
| Complete small-subtree history | 238.1 / 250.8 | 820.0 / 822.9 | 360.2 / 365.5 |
| First page, whole graph | 38.6 / 39.8 | 34.6 / 35.2 | 176.5 / 194.5 |
| Complete whole-graph history | 911.6 / 922.8 | 3,550.1 / 3,569.2 | 3,461.9 / 3,515.4 |
| One entry's provenance | 203.6 / 205.2 | 480.9 / 484.1 | 306.5 / 307.3 |

Query preparation and subtree resolution are separate from history timings.
First pages request 10 matching commits with a 100-commit scan bound. The sparse
small-subtree pages return only 1/1/2 matching commits, with continuation, not a
claim that the subtree has only those changes. The small subtrees contain 9/9/73
nodes respectively. Whole-graph preparation takes 12.8/18.4/61.9 ms p50.

Complete single-node history returns 51/251/51 commits; complete small-subtree
history returns 3/10/4. Complete whole-graph history includes the large initial
graph-creation diff, not just sparse edits. Every sampled result is checked
against the generated expected commits. The measured interval includes client
result construction, assertions, and JSON serialization for byte counting,
not only SQL execution.

The baseline performs two SQL diff calls per compared commit: 404 round trips
for 203 commits and 2,004 for 1,003. A ten-result leaf page uses 80 trips in
these fixtures. Provenance uses one entry-diff query per comparison plus a
current-row lookup: 202/1,002/202 trips. These counts are an obvious remote
latency risk. Preparation eagerly loads ancestry even for the first page;
scan bounds limit subsequent comparisons, not initial commit-graph loading.

The equivalent snapshot baseline is slower here: complete leaf history p50 is
370/1,833/350 ms and small-subtree history is 779/2,852/2,319 ms. It uses
1,211/6,011/1,211 round trips, including schema-existence checks. These are
comparisons of the implemented strategies, not proof of optimal SQL plans.
Large `IN` lists and full before/after payloads also contribute to broad-scope
cost; do not attribute every millisecond to Dolt's underlying history traversal.

The one-call native owner-filtered history query returns 10,251/51,051/4,221
snapshot rows, versus 51/251/51 actual changing commits. Its p50 is approximately
18.7/56.3/9.3 ms, but its output is **not correctness-equivalent** to change history.
Result byte counts for every measurement are emitted by the benchmark.

Client RSS at the end was about 313/367/573 MiB; this is neither a peak nor
server memory consumption. Host CPU/memory details are emitted, but server
CPU, peak memory, physical disk I/O, cold-cache behavior, remote latency,
concurrency, and physical history-storage growth were not measured.

### Interpretation and remaining work

Scoped history and recursive historical reads are feasible in the tested forms.
Bounded pages look promising locally; complete scans grow with history length
even for sparse scopes. A provisional interaction target to discuss is
sub-200 ms for a scoped first page, with explicit continuation or asynchronous
work for longer scans, not a production SLA.

Before extrapolating to tens of thousands of turns, compare fewer-round-trip
native/batched query shapes and investigate commit filtering. Consider a
derived per-commit change index only if those measurements justify it; no
production cache/index is introduced here.

### Round-trip reduction: follow-up plan and outcome

The 2,004 SQL calls above are **sequential client/server round trips**, not just
internal SQL operations. An additional 5/20/50 ms network RTT would add roughly
10/40/100 seconds to that complete-history baseline, before accounting for
bandwidth and server load. A measured ten-result leaf page also needs 80 trips.
These are arithmetic illustrations, not remote-server measurements. The
current loop is a correctness baseline, not a remote-access design.

The follow-up plan was to test set-based composition first, then a bounded
server-side procedure if needed, and only then consider a derived index.
Preserve the existing exact results, ancestry, scope, and cursor contracts.
Measure protocol requests and bytes as well as local execution, and expose
round-trip amplification with added waits rather than claiming a real remote
deployment. The set-based route worked, so no procedure or index was introduced.

#### Verified query shapes

- A derived-table reference inside `DOLT_DIFF` failed with `table not found: p`.
  The lateral form failed with `only literal values supported` for `p.parent`.
  These failures concern the table function, not recursive CTEs in general.
- Native `dolt_diff_node` and `dolt_diff_entry` system tables join successfully
  to parent/child pairs. A recursive ancestry CTE works in the small probe.
  The implemented strategy instead feeds the already prepared, ordered pairs
  through `JSON_TABLE`, preserving both first/all-parent ordering and avoiding
  another ancestry traversal in the query.
- Both diff sources use `AS OF` the pinned tip. Join on **both** `to_commit`
  and `from_commit`, not just child hash, so merge comparisons retain the
  first-parent baseline. The explicit pair list excludes unrelated branches
  and working changes.
- Fixed scopes use literal node/owner predicates on both row images. Historical
  membership uses a recursive `(revision, id)` CTE over the native history
  snapshots at the requested pair endpoints. Snapshot rows are useful for
  membership, not a substitute for native change rows.
- Union node/entry differences into one projection and use `DENSE_RANK` on
  the prepared commit ordinal to page **commits**, retaining all of a selected
  commit's changed rows. Decode through the existing shared change helpers.

One successful query does not imply a good plan. Initial scope-join/self-join
forms were too slow on the larger fixture; those benchmark runs were stopped
and are not included below. Plan inspection showed repeated native index
lookups and a scope semijoin. The tested implementation uses literal fixed-scope
predicates and window ranking instead.

An additional `to_commit IN (...)` predicate changed merge results on Dolt 2.8.0,
including missing or duplicate side-branch changes. The dedicated
[predicate investigation](PREDICATE-INVESTIGATION.md) now reproduces the anomaly
with one two-row table, without CTEs or joins, and records the indexed/unindexed
plans. The final repeated matrix found 720 mismatches in 2,400 comparisons;
unfiltered and first-parent controls matched. That rewrite is **not used**;
the implementation retains exact parent/child joins and is checked against
direct diffs and snapshot comparisons, without silently deduplicating results.
The subsequent upstream search found the matching
[dolthub/dolt#12139](https://github.com/dolthub/dolt/issues/12139), fixed by
[dolthub/dolt#12143](https://github.com/dolthub/dolt/pull/12143), merged after
the tested 2.8.0 release. Upstream also identifies incorrect unfiltered fork
scans, so omitting the predicate is not a general safeguard. Qualification on
a build containing that fix is pending; no new binary has been installed,
built, or tested. See the investigation's next steps before treating this query
path as production-proven.

#### Correctness and request counts

The expanded live suite passes 10 tests, including the parent test and nine
subtests. It checks set/direct/snapshot equality for node/list scopes, moves,
renames, copies, deletions, fixed/historical membership, first/all-parent
merges, and unrelated branches. It also checks:

- One SQL request for complete nontrivial set-based history.
- Root-only history returns no changes without a diff query.
- Collecting every page with scan windows of 1, 5, and 100 skips/duplicates
  no commits. Sparse pages and query-bound cursors retain their semantics.
- Pinned queries exclude working edits and remain unchanged after branch
  advancement; a newly prepared branch rejects the previous cursor.
- Historical membership agrees on an 80-node-deep path. This is correctness
  evidence, not a latency result for deep dynamic membership.

The set strategy makes **one MySQL request per nonempty comparison window**,
and one for an explicit complete-history request. Preparation still takes
three requests for explicit IDs and normally five for a tip-resolved subtree.
It eagerly loads full ancestry. Provenance is unchanged and still uses
per-commit entry comparisons; it is not optimized by selecting set-based history.

`scannedCommits` reports logical cursor consumption, as in the original API.
The SQL strategy may evaluate the rest of the requested window before selecting
the first matching page, and native diff tables can traverse history beyond
that window internally. Neither `scanLimit` nor a short page is a bound on
server CPU/I/O. An explicit complete-history call is not a bounded page.

#### Follow-up measurements

Same three profiles, hardware, one warm-up, and three measured local samples
as above. The following **p50 / p95 milliseconds** are from the follow-up run,
including the same assertions/result construction/serialization:

| Operation | `default` | `long` | `wide` |
|---|---:|---:|---:|
| Leaf first page, direct baseline | 32.4 / 34.6 | 41.2 / 47.6 | 34.0 / 38.5 |
| Leaf first page, set | 50.2 / 50.9 | 78.5 / 86.9 | 91.9 / 92.3 |
| Complete leaf history, direct baseline | 194.4 / 197.1 | 984.1 / 1,023.9 | 274.4 / 306.1 |
| Complete leaf history, set | 48.9 / 50.9 | 96.5 / 97.8 | 90.5 / 90.6 |
| Complete small fixed subtree, set | 52.4 / 52.7 | 97.4 / 110.5 | 105.3 / 109.4 |
| Whole-graph first page, set | 139.3 / 140.7 | 174.2 / 176.7 | 293.2 / 297.2 |
| Complete whole-graph history, set | 548.7 / 570.2 | 653.7 / 660.2 | 1,334.2 / 1,377.4 |

The complete 1,000-edit leaf query drops from **2,004 requests to one** and from
about 984 ms to 96 ms locally, excluding unchanged preparation (about 10.5 ms).
Local first pages can be slower with set queries because of extra server work;
the advantage is not universally lower local execution time.

A dedicated measured connection uses an ordinary Node TCP socket so the
benchmark records actual MySQL protocol bytes read/written per operation, not
just serialized API results. For complete leaf history in `long`:

| Strategy | Requests | MySQL bytes sent | MySQL bytes received |
|---|---:|---:|---:|
| Direct | 2,004 | 461,922 | 2,867,137 |
| Set | 1 | 115,095 | 596,460 |

The same API result is returned. Fewer repeated result-set headers also reduce
response bytes. Preparation adds 183,154 received bytes in this profile.
Socket counters exclude connection setup, TLS (not used here), TCP/IP framing,
and retransmissions. One MySQL command can still stream many TCP packets.
The `wide` complete whole-graph set result receives about 20.8 MB: bandwidth
and response size remain important even with one request.

The injected-delay cases request a 20 ms client-side wait before each SQL call;
Windows timers overshot, so the benchmark also records the **actual summed
wait** per sample. This models serial request-latency amplification only,
not a remote network, bandwidth limits, TLS, or server load.

| Prepare + ten-result leaf page, p50 | Direct (83 requests) | Set (4 requests) |
|---|---:|---:|
| `default` | 2,579 ms | 170 ms |
| `long` | 2,585 ms | 199 ms |
| `wide` | 2,586 ms | 216 ms |

Actual inserted waits total roughly 2.47-2.52 seconds for the direct pages
and 0.11-0.12 seconds for set pages. A separate **single sample, no warm-up**
of complete `default` history took 12,601 ms direct versus 84 ms set, with
12,129 ms versus 34 ms of actual inserted wait. These are not measurements of
a 20 ms RTT network or statistically meaningful tail estimates.

#### Next steps after round-trip reduction

The prototype resolves the per-commit protocol-request problem for scoped
history, without a procedure or derived change index. It does not yet establish
production remote latency or scaling to an author-year of history.

1. Keep the explicit set strategy and baseline available while evaluating
   real remote/TLS latency, larger histories, query cancellation, and response
   budgets. The wide whole-graph first page already exceeds the provisional
   200 ms local budget. Investigate pruning/selection plans before introducing
   a derived index.
2. Measure historical-membership queries separately. Their recursive snapshot
   work can be expensive; the deep historical correctness subtest took about
   5.7 seconds including fixture work and both strategies. The table above
   covers **fixed scopes**, not that case or scaled all-parent histories.
3. Reduce or cache revision-bound preparation if measurements justify it,
   and consider the same native-table technique for entry provenance. Neither
   eager ancestry loading nor provenance's request amplification is solved here.
4. Bounded representation work can now proceed against this read model.
   Line-level blame and cold/concurrent load tests remain separate follow-ons.

Remaining work includes line/range text blame (especially repeated/moved lines),
performance of historical-membership and all-parent queries at scale, structural
churn, cold/remote/concurrent measurements, and schema evolution. The current
reader assumes the stable `node`/`entry` schema, handles its initial creation,
and excludes working changes. Entry provenance requires a current entry and
full first-parent ancestry, and stops at that identity's latest creation.
Recorded metadata is synthetic in these fixtures.

The original experiment questions and criteria below remain the design record;
the coverage and limitations above distinguish completed work from follow-ons.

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
