# Hydrate -> Immer -> Persist

**Status: implemented experiment; not an adopted application architecture.**

Explore editing an entire story snapshot as JSON-compatible JavaScript state
with Immer, then persisting the intended changes to Dolt. The aim is to express
story operations and tests without making each caller manipulate SQL rows.

Build on the verified storage behavior in the
[Dolt story-tree spike](../dolt-story-tree/README.md), informed by the
[evolving design](../../docs/design.md). This is not a production architecture
commitment.

## Run

Requires Node.js 22.18 or newer, npm, and Dolt on `PATH` or an absolute path
in `DOLT_BIN`. Validated with Node.js 25.6.1, Dolt 2.8.0, Immer 11.2.14,
and mysql2 3.26.0. From the repository root in PowerShell:

```powershell
npm.cmd --prefix spikes\dolt-story-tree install
npm.cmd --prefix spikes\hydrate-immer-persist install
$env:DOLT_BIN = 'C:\tools\dolt\bin\dolt.exe'
npm.cmd --prefix spikes\hydrate-immer-persist test
npm.cmd --prefix spikes\hydrate-immer-persist run demo
```

Omit the environment assignment if Dolt is already on `PATH`. Installs use
your configured npm registry. The first install is needed because this package
imports the earlier spike's server and commit helpers; its schema and tests
are not changed. The new package owns its Immer, fractional-indexing, diff,
and SQL-client dependencies. No application dependency is added.

`test` typechecks and runs eleven live integration tests. `demo` prints:

- Deterministically serialized before/after story JSON and a unified text diff.
- Immer's forward and inverse patches.
- The planned SQL row changes: two value updates, one same-entry move, and one
  inserted copy. Location changes use an extra temporary-location update
  internally; the printed plan describes final row changes, not every statement.
- The actual Dolt commit diff, asserting three modified entries and one added
  copy. The moved occurrence is a modified row, not a removed/added pair.
- Initial/edited Dolt commit hashes and a final assertion-success message.

The demo preserves a fresh `cold-open-immer-*` directory under the OS temporary
directory and prints its path. It contains the `hydration` database,
`server.yaml`, and `server.log`. Tests use separate servers and remove their
fixtures. All servers bind to loopback and stop on normal completion, caught
errors, or handled interrupts, using the earlier spike's lifecycle helper.
This synthetic local demo uses passwordless `root`, not production credentials.

To browse a preserved run, start `dolt sql-server --config` with its
`server.yaml`, using that run directory as the working directory. Connect a
MySQL client to the configured port, database `hydration`, user `root`, empty
password. Stop that manually started server yourself.

## Implementation

- [model.ts](model.ts): typed normalized state, deterministic JSON, lossless
  row hydration, and graph/occurrence validation.
- [fixture.ts](fixture.ts): the stable-entry schema and a six-node story with
  shared references, an empty list, equal scalar list values, and a user `_id`
  field. Synthetic fixture ids are fixed; new copies/fields get UUIDs.
- [edit.ts](edit.ts): Immer recipes, typed text edits, and occurrence moves/copies.
- [store.ts](store.ts): consistent hydration, position reconciliation, changed-row
  planning, transactional writes, advisory branch locks, and stale-base checks.
- [spike.test.ts](spike.test.ts): round trips, field edits, identity-preserving
  moves/reorders, list swaps/copies, invalid edits, rollback, stale state,
  concurrent persistence, and branch routing.
- [demo.ts](demo.ts): readable end-to-end editing and an explicit Dolt commit
  after SQL persistence.

## Questions

- Can hydration and persistence round-trip a story without losing identity,
  field types, references, or ordering metadata?
- Do stable entry ids make repeated list values and moves easier to track
  without coupling identity to a parent or position?
- Can tests describe meaningful edits as ordinary JavaScript operations?
- How should Immer patches map to minimal row changes, especially for moves?
- How do we reject edits based on a snapshot that is no longer current?
- Are deterministic JSON snapshots and text diffs useful for inspecting edits?

## Experimental architecture

```text
Consistent Dolt snapshot + base-state metadata
                    |
             Lossless hydration
                    |
       Normalized JSON-compatible state
                    |
             Immer edit recipe
                    |
        Next state + Immer patches
                    |
       Validate and compute row changes
                    |
       Base-state check + SQL transaction
                    |
         Reload and compare with next state
```

Keep the experiment isolated from the application. Start with a small complete
story, not partial hydration or a large-manuscript performance exercise.

### Representation

- Represent each node once, keyed by stable id, with explicit references.
  Immer requires a unidirectional JavaScript tree, even when the logical
  content graph shares nodes or has cycles through non-hierarchy references.
  Native object references must not make one object reachable by several paths.
- Keep system identity and type metadata separate from user-defined fields;
  a user's `summary` or `_id` field must not collide with node metadata.
- Preserve the information needed to reconstruct the SQL rows, including
  string versus text types, empty-list headers, and ordering keys. The
  existing spike's `readStory` is a readable projection, not a lossless format.
- A nested tree can be a derived presentation; it should not be the only
  authoritative representation of the underlying graph.
- Read from one consistent revision or transaction snapshot so hydration
  cannot combine nodes and fields from different moments.

### Stable entry identity and experimental storage

This experiment implements the following proposal, leaving the completed SQL
spike's schema and regression tests unchanged.

The existing SQL spike ([spikes/dolt-story-tree](../dolt-story-tree/README.md))
identifies an entry by `(node_id, field_key, pos)`.
That makes location its identity: moving an item between parents or changing
its position produces a removed row and an added row.

Instead, give every entry row an immutable `entry_id` primary key and retain
the old tuple as a unique location constraint. The node table is unchanged.
For the spike's current string/text/reference/list subset:

```sql
CREATE TABLE entry (
  entry_id   CHAR(36) PRIMARY KEY,
  node_id    CHAR(36) NOT NULL,
  field_key  VARCHAR(128) COLLATE utf8mb4_bin NOT NULL,
  pos        VARCHAR(64) COLLATE utf8mb4_bin NOT NULL DEFAULT '',
  type       VARCHAR(8) NOT NULL,
  text_value LONGTEXT NULL,
  ref_id     CHAR(36) NULL,
  UNIQUE KEY entry_location (node_id, field_key, pos),
  CHECK (
    (type IN ('string', 'text') AND text_value IS NOT NULL AND ref_id IS NULL) OR
    (type = 'ref' AND text_value IS NULL AND ref_id IS NOT NULL) OR
    (type = 'list' AND text_value IS NULL AND ref_id IS NULL AND pos = '')
  )
);
```

This is one uniform identity mechanism for scalar entries, list headers,
and list items, rather than a separate list-item table. Distinguish:

| Identity or location | Meaning |
|---|---|
| Node id | The content being referenced |
| Entry id | A particular field row or list occurrence |
| Owner, field key, and position | Where that entry currently lives |

For a reference-list item, expose its entry id as `itemId` beside its typed
value, for example `{ itemId: "entry-17", value: { type: "ref", nodeId: "beat-4" } }`
(symbolic ids shown). Other row ids and original position keys can remain in
read-only snapshot metadata. The ordered array expresses desired list order;
the persistence layer reconciles that order with the original storage keys.

- A value edit, reorder, or move preserves the existing entry id. A move
  updates owner/position columns on that row instead of changing its primary
  key. Unaffected entries retain their ids and position keys.
- Copying an occurrence allocates a new entry id, even when both occurrences
  reference the same node or contain equal scalar values. Deleting and
  recreating an occurrence also creates a new entry identity.
- Allocate ids once when entries are created, before branching where
  applicable. Hydration and serialization must never regenerate them;
  branches and clones inherit the ids recorded in their shared history.
- The location constraint still prevents two rows occupying the same field
  position. Stable ids do not themselves solve ordering-key collisions,
  transient uniqueness violations during reordering, or semantic merge conflicts.

This is an experimental schema, not an adopted replacement for the schema in
the design document. See its
[conditional adoption checklist](../../docs/design.md#151-conditional-adoption-checklist-hydrate---immer---persist)
for decisions and dependent sections to reconcile if the experiment succeeds.

### Editing and persistence

- Use Immer to produce next state and patches without mutating the base.
- Do not assume one Immer patch equals one SQL statement or one semantic
  story operation. Array indices are not stable database identities, and
  Immer patches are not guaranteed to be minimal.
- First establish a simple before/after comparison by stable node and entry
  identity. Evaluate patches as a way to narrow that comparison, not as the
  only source of persistence semantics.
- Preserve unaffected ordering keys. A move should not require rewriting
  every sibling merely because array indices changed.
- Validate the intended state and persist all row changes atomically. Failed
  persistence must leave no partial edit.
- Define and verify stale-snapshot rejection. Checking only the Dolt commit
  hash is insufficient: SQL writes can change a branch's working state
  without advancing its Dolt HEAD.
- Keep SQL transaction completion distinct from the versioned Dolt commit,
  with an explicit turn/commit boundary rather than a Dolt commit per patch.

## Demonstration and success criteria

Use a project with two scenes, ordered beats, prose, an empty list, and a
shared reference.

1. Hydrate and persist an unchanged story; verify identical persisted rows,
   including entry ids, field types, and ordering metadata.
2. Rename a scene and edit prose through Immer. Assert clear expected-state
   objects, then reload from Dolt and compare.
3. Move a beat between scenes. Verify that both its node id and the moved
   occurrence's entry id survive, its location changes on the same row,
   and unaffected siblings retain their ordering keys.
4. Edit a node referenced from multiple places. Verify it remains one node
   and all references still target that identity.
5. Reject an invalid edit and force a persistence failure; verify neither
   can leave a partially changed database.
6. Attempt persistence after another writer changes the base. Cover both an
   advanced Dolt HEAD and working-state changes without a new Dolt commit.
   Reject stale edits explicitly rather than silently overwriting new work.
7. Print deterministic before/after JSON and a text diff, alongside Immer
   patches and the resulting SQL-row changes.
8. Reorder list occurrences and copy a reference so the same node appears
   more than once. Verify preserved ids for moved/reordered occurrences,
   fresh ids for copies, and lossless reload of their distinct identities.

Use stable object-key ordering for JSON output, while preserving meaningful
list order. JSON text diffs are an inspection aid, not the persistence or
prose-merge algorithm; structural comparisons and prose-level diffs serve
different purposes.

## Deliverables and boundaries

The package provides a repeatable assertion-backed demo, focused tests, and
the implementation described above. It reuses the earlier server/commit helpers
and node ids, but seeds its own entry schema and fixture.

Raw session isolation and bounded merge mechanics belong in the
[Dolt story-tree spike](../dolt-story-tree/README.md). This experiment can
later express those scenarios through the editing interface, without
replacing their lower-level regression coverage.

## Findings and limitations

- **The representation round-trips the supported subset.** Node ids, entry
  ids, string/text distinctions, references, empty-list headers, repeated
  values, and ordering keys survive hydration and unchanged persistence.
  Nodes live in one dictionary and references carry ids, not native object
  pointers. System state and a user's `_id` field do not collide. The subset
  is string/text/reference values and lists of those; null, bool, number,
  type guides, and external blobs are not implemented.
- **Arrays are the editing surface, not storage identities.** List occurrences
  carry `itemId`; scalar/header ids and original positions stay in frozen
  snapshot metadata. The baseline uses before/after comparisons, not a generic
  patch-to-SQL compiler. Field keys identify scalar/header slots in this
  prototype: a field-key rename is removal/creation, not a stable-entry rename.
- **Moves and copies are distinguishable.** Cross-scene moves update one
  existing entry; copies insert a new entry targeting the same node. Unaffected
  rows remain identical. Equal scalar values also remain distinct occurrences.
- **Ordering reconciliation preserves a longest increasing subset of existing
  keys** within each list, then uses `fractional-indexing` to fill gaps. Keys
  are limited to 64 characters. This small prototype uses a quadratic anchor
  search and does not rebalance exhausted keys. A reorder can have several
  equally minimal key assignments; it does not infer a unique user-intended
  move from the final permutation.
- **Unique locations need a two-phase write.** Changed locations first move to
  entry-specific reserved `$pending-...` field keys inside the SQL transaction,
  then to their final locations. This permits list swaps without deleting or
  changing the identities of moved entries. Reserved keys are rejected in
  editable state; no temporary location is visible after commit or rollback.
- **Stale checks include content, not only history.** Under a branch lock,
  persistence compares the database, branch, Dolt HEAD, and every node/entry row
  with the frozen base inside a SQL transaction. It rejects an empty intervening
  Dolt commit, unrelated working edits without a commit, and the wrong branch.
  Schema is assumed fixed during an editing operation.
- **Named locks are advisory, not database-wide write exclusion.** Hydration and
  persistence calls serialize through a server-local lock keyed by database
  and branch. Two concurrent persistence calls from the same base yield one
  success and one stale-state rejection, rather than silently merging edits.
  Direct SQL writes, Dolt commits, and other writers must not race the protected
  critical section unless they honor the same lock. External changes completed
  before persistence are detected; arbitrary non-cooperating writers during
  persistence are not made safe. Use an idle dedicated connection and one
  operation at a time per connection; this is not a production pool protocol.
- **Failures are observable and atomic in the tested cases.** Dangling refs,
  duplicate occurrence ids, and hierarchy cycles are rejected. An injected SQL
  check-constraint failure after an earlier update rolls back the whole edit;
  the connection can then perform a valid retry. SQL persistence does not create
  a Dolt commit. The demo commits explicitly afterward and verifies the state
  and entry identities again.
- **JSON diffs are useful debugging evidence, not prose merging.** Object keys
  are canonicalized and list order is retained. The demo prints Immer patches
  alongside changed rows so their differing granularity is inspectable. Long
  prose still occupies a string value; author-facing prose diffs and semantic
  merge decisions remain separate work.

UI, agents, lazy loading, automatic conflict resolution, production connection
pools, schema generation, external blob storage, and manuscript-scale
benchmarking are out of scope.
