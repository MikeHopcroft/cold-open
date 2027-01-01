# Spikes

- [DockView layout manager](dockview-layout-manager/README.md)
  (**prototype evaluated; investigate further**): Docked splits, tabs, and
  versioned layout restore worked in Chromium. Keyboard placement and resizing
  use host controls; screen-reader and production editor integration remain open.
- [Azure hosting and customer authentication](azure-hosting-auth/README.md)
  (planned): Compare low-administration UI/API hosting and approachable
  customer sign-in without Microsoft accounts or a custom domain.
- [Foundry agents](foundry-agents/README.md): Configure and deploy Azure Foundry
  agents; explore A2A delegation and reuse of saved context.
- [Authenticated remote tools](foundry-remote-tools/README.md): Let a Foundry
  agent call tools on an ngrok-exposed service using Microsoft Entra ID authentication.
- [Dolt story tree](dolt-story-tree/README.md): Model a cold-open tree in Dolt
  and demonstrate cloning, branching, modification, commits, session isolation,
  and bounded merge behavior.
- [Hydrate -> Immer -> Persist](hydrate-immer-persist/README.md): Demonstrate
  lossless story hydration, Immer edits, stable entry ids, and transactional
  persistence to Dolt with stale-state rejection.
- [Semantic operations](semantic-operations/README.md): Demonstrate explicit
  editing operations, atomic batches, turn ownership, serialized writes,
  and recoverable saves instead of inferring intent from edited snapshots.
- [Text editing and annotation tracking](text-editing-annotations/README.md)
  (stage 1 implemented): Demonstrate logical-document edits, conservative
  annotation mapping, local undo, and atomic persistence; passage semantics
  and storage optimization are deferred appendix ideas.
- [Graph representation and navigation](graph-representation/README.md)
  (local baseline implemented): Demonstrate bounded graph reads, revision-bound
  paging, explicit coverage, and one identity-aware endpoint comparison with
  client/prose and agent adapters. Live LLM evaluation remains pending.
- [Git-native collaborative authoring](git-authoring/README.md) (planned):
  Exercise author/agent turns with native files and Git, passage annotations,
  edited proposal fragments, concurrent contributions and history reuse.
- [Browser-local Git authoring](browser-git-authoring/README.md)
  (schema, fixture, and disposable repositories validated): Define ordered named
  nodes, semantic text paths, and an Earnest fixture with lossless reconstruction.
  Disk and memfs repository creation and guarded cleanup pass on Windows;
  editing APIs, browser storage, and recovery remain unimplemented.
- [Graph history and blame](graph-history/README.md) (scoped history and row
  provenance implemented): Verify node/list/subtree history, recursive historical
  queries, ancestry-bound paging, and one-query set-based history; measure warm
  latency and per-request amplification. Text blame is deferred.
    A [dedicated predicate investigation](graph-history/PREDICATE-INVESTIGATION.md)
    reproduces missing/duplicate native diff rows with a redundant commit filter
    on Dolt 2.8.0. It matches upstream dolthub/dolt#12139; validation against the
    merged fix remains pending.
- [Live draft](live-draft/README.md) (frozen at tag `spike/live-draft`):
  Test whether several people can edit one draft at once, with text in Yjs and a
  JSON tree, without losing any edit that was shown as saved.
- [Agent landing](agent-landing/README.md) (stages 1 to 4 of 5 done, and stage 5
  ready to try): Test whether an
  agent's work can be merged into a draft, and undone, while people type.

## Rules for new spikes

These apply from `live-draft` onward. Earlier spikes are left as they are.

- Each spike has its own folder, `package.json`, and README. The README starts
  with the question it answers and how we will know it succeeded.
- A spike never imports from another spike. Copy what you need.
- A spike may import from `core/`, `agent/`, and `eval/`. The app never imports from a
  spike.
- Spikes stay out of the root type check, tests, and build, so a change to the
  core never requires fixing one.

**Freezing.** When a spike has answered its question:

1. Record its findings in its README.
2. Change its status line to `**Status: frozen at tag spike/<name>.**`, and mark
   it as frozen in the list above.
3. Commit, then tag that commit `spike/<name>` and push the tag.

A frozen spike is not maintained, and may stop working as the core changes. To
run it again, check out its tag, which has the core it was written against.

## Storage and editing journal

Keep this brief: motivation, observed learning, and intended next step for each
experiment. Detailed evidence and limitations belong in each spike's README.
These entries explain our direction, not adopted architecture decisions.

### Dolt story tree

**Motivation:** Verify that local Dolt can store a story graph and support
branching, history, session isolation, and bounded merge cases.
**Learning:** The SQL-server approach worked for those scenarios, including
explicit conflict inspection and resolution. A live database needed publishing
to a local remote before cloning; raw row merges are not story-level validation.
**Next:** Make edits easier to express without SQL while preserving identity
and storage details.

### Hydrate -> Immer -> Persist

**Motivation:** Edit normalized JavaScript state naturally and persist changes
without losing types, ordering, or shared-reference identity.
**Learning:** Lossless hydration and stable entry ids worked: moves modify an
existing occurrence and copies create a new one. Before/after comparison was
more useful than direct patch translation, but introduces reconciliation work.
Stale checks need working-state content as well as HEAD, and advisory locking
protects only cooperating writers.
**Next:** Test whether explicit semantic operations and the single-turn-owner
model simplify the write path while retaining atomicity and clear failures.

### Semantic operations

**Motivation:** Carry move/copy/set/delete intent directly rather than infer it
from final state, and centralize mutations behind a turn-aware gateway.
**Learning:** Direct operations removed whole-state persistence reconciliation.
Atomic batches, durable versions, and advisory branch locks rejected stale and
unauthorized requests; a sealed turn marker enabled recovery around the separate
SQL/Dolt commit boundary. This still requires cooperating writers, final graph
validation, and explicit handling of lost responses.
**Next:** Explore text editing/annotations and bounded graph representations
before agent/UI integration. Semantic merge and manuscript-scale measurements
remain candidates; deepen recovery once the deployment/retry model is agreed.

### Text editing and annotation tracking

**Motivation:** Let CodeMirror changes and agent search/replace share precise
text edits and annotation mapping without first settling passage storage.
**Learning:** Headless editor changes and agent-style replacements produced
equivalent text/anchors. Conservative mapping detaches fully replaced ranges;
inverse text changes alone do not restore anchors, so local undo retains their
prior state. Text and anchors persist atomically through the existing gateway.
A synthetic 2,000-small-edit storage experiment showed manageable growth
(10.3-14.1 MiB with one Dolt commit per edit), not evidence that passage storage
is needed. This excluded annotation evidence and is not a production bound.
**Next:** Retire stage 2 from active work; preserve semantic passages and hidden
storage optimization as separate appendix ideas. Test graph history next,
revisiting text storage only for measured costs or concrete product needs.

### Graph representation and navigation

**Motivation:** Let an agent discover and understand bounded graph fragments
and let both client and agent present changes from one structured comparison.
**Learning:** Eighteen deterministic tests and a local demo verified separate
paging, projection and whole-response byte limits; selected-path context; and
shared/cyclic/missing references. One endpoint comparison feeds client text-diff
inputs and agent output without inventing copy/move intent. Pinned lazy handles
retain old prose and locations. On the small fixture the structured diff was
5,609 bytes versus an 860-byte id-keyed raw patch; JSON-lines/hybrid wrappers
were slightly larger than JSON. This establishes correctness, not a winning
agent notation. Reads still materialize the full requested work before paging.
**Next:** Review coverage/verbosity tradeoffs and run the documented reader tasks
when model access is available. Production snapshot retention and larger-data
measurements remain open. Keep precise annotation mapping separate from
endpoint presentation; this spike did not require Dolt history qualification.

### Git-native collaborative authoring (planned)

**Motivation:** Test the familiar files/Git/coding-agent workflow as the baseline,
adding author-oriented editing, annotations, proposal fragments and type guides
rather than reproducing Git's experience through a database API.
**Learning:** Not yet implemented. Stable annotation/history references and
semantic integration remain service responsibilities with either backend;
the planned scenarios will test their actual cost on Git.
**Next:** Start with a readable play, an author turn that edits/moves/deletes
and annotates, and an agent turn that explores the native diff and addresses
the linked annotation. Continue through edited proposals, concurrent worktrees,
turn history, merges and cherry-picks in isolated local fixture repositories.

### Graph history and blame

**Motivation:** Establish whether Dolt can provide useful Git-like node,
subtree, and node-list history and blame at interactive latency.
**Learning:** Historical recursive CTEs and scoped diffs worked; native history
tables include unchanged snapshot rows. Fixed versus historical membership and
incoming occurrence changes need explicit policies. Row/content/location
provenance differ. Warm 1,000-edit leaf history took about one second with 2,004
SQL calls; bounded pages were faster, but remote latency remains untested.
Native diff-table joins then reduced that complete-history query to one request
and about 96 ms locally, with unchanged preparation. Injected per-request waits
confirmed the benefit; no procedure or derived index was needed. This is not
a real remote measurement, and preparation/provenance still need attention.
**Next:** Qualify a build containing the merged fix in
[dolthub/dolt#12143](https://github.com/dolthub/dolt/pull/12143) for the matching
native diff anomaly before deepening optimized history dependencies. The latest
stable 2.8.0 predates that merge; no fixed build has been tested. Bounded representation
work can proceed independently. Before production
history access, measure real remote behavior, longer histories, dynamic
membership, and preparation/provenance costs; line blame and cold/concurrent
measurements remain open.
