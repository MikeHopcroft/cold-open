# Semantic operations

**Status: implemented experiment; not an adopted application architecture.**

Explore a small, directly callable TypeScript editing API with explicit semantic
operations and atomic batches. Test whether known operation intent simplifies
persistence and concurrency compared with unrestricted state editing.

Build on the stable-entry schema and verified storage behavior from
[Hydrate -> Immer -> Persist](../hydrate-immer-persist/README.md) and
[Dolt story tree](../dolt-story-tree/README.md). Preserve both experiments as
working baselines. This is not an adopted application architecture.

## Run

Requires Node.js 22.18 or newer, npm, and Dolt on `PATH` or an absolute path
in `DOLT_BIN`. Validated with Node.js 25.6.1, Dolt 2.8.0, mysql2 3.26.0,
and fractional-indexing 3.4.0. From the repository root in PowerShell:

```powershell
npm.cmd --prefix spikes\dolt-story-tree install
npm.cmd --prefix spikes\hydrate-immer-persist install
npm.cmd --prefix spikes\semantic-operations install
$env:DOLT_BIN = 'C:\tools\dolt\bin\dolt.exe'
npm.cmd --prefix spikes\semantic-operations test
npm.cmd --prefix spikes\semantic-operations run demo
```

Omit the environment assignment if Dolt is on `PATH`. Installs use your
configured registry. The earlier packages must be installed because their
helpers resolve dependencies from their own directories. No application
dependency or earlier spike implementation is changed.

`test` typechecks and runs twelve live integration tests. `demo` prints the
semantic batch, resulting canonical JSON, actual Dolt entry diff, and revision
hashes. It asserts three modified entries and one added copy, then restarts
the server and verifies the saved state and clean working set.

The demo preserves a fresh `cold-open-semantic-*` directory under the OS
temporary directory and prints its path. It contains database `semantic`,
`server.yaml`, and `server.log`. Tests use separate temporary servers and remove
their fixtures. The reused lifecycle helper binds servers to loopback and stops
only its own child process on normal completion, caught errors, or handled
interrupts. This synthetic local experiment uses passwordless `root`.

To browse a preserved run, use that directory as the working directory and
start `dolt sql-server --config` with its `server.yaml`. Connect to the configured
port, database `semantic`, user `root`, empty password. Stop a manually started
server yourself.

## Implementation

- [operations.ts](operations.ts): semantic operation types, targeted SQL reads
  and writes, fractional positions, and final graph validation.
- [gateway.ts](gateway.ts): atomic batches, ownership, durable versions,
  branch routing, save recovery, and abandonment.
- [sql.ts](sql.ts): branch checks, advisory locks, SQL transactions, and
  full-row reads used only for inspection.
- [fixture.ts](fixture.ts): the earlier stable-entry fixture plus `edit_turn`.
- [spike.test.ts](spike.test.ts): twelve live behavior and recovery tests.
- [demo.ts](demo.ts): an assertion-backed editing/save/restart scenario.

## Motivation

The Immer experiment demonstrated lossless normalized snapshots, stable
occurrence identities, and atomic persistence. However, its persistence layer
must compare whole before/after states, reconcile ordering, and reject stale
snapshots. A final list permutation does not uniquely express which item the
caller intended to move.

An explicit operation can carry that intent directly. ColdOpen's one-turn-owner
model also lets us investigate a simpler write gateway rather than treating
arbitrary concurrent edited snapshots as the primary write interface.

Semantic operations do not eliminate concurrency: two requests can still move
the same item, delete a destination, or jointly create a hierarchy cycle.
Serialization and stale-intent checks remain separate requirements.

## Questions

- Can operations map directly to bounded row changes without whole-story
  hydration or a generic before/after persistence compiler?
- Can a small vocabulary express realistic multi-step edits clearly?
- Can turn ownership, branch routing, serialization, and stale-request rejection
  form one understandable mutation contract?
- Can failures leave neither partial content nor an advanced state token?
- Which graph-wide checks remain necessary despite knowing operation intent?

## Implemented editing contract

The operations distinguish content, field, and occurrence identity:

| Operation | Meaning |
|---|---|
| `createNode` | Create content with a new node identity. |
| `setField` | Assign a typed scalar/reference field value, preserving an existing field row's identity. |
| `createList` | Create an empty list field with a fresh header identity. |
| `renameField` | Change a field key while preserving its header and item identities; reject an occupied destination key. |
| `insertItem` | Insert a new list occurrence with a fresh entry id. |
| `moveItem` | Move an existing occurrence within or between lists, preserving its entry id and value. |
| `copyItem` | Create a fresh occurrence with the same value; a reference still targets the same node. |
| `removeItem` | Remove an occurrence, not its referenced node. |
| `removeField` | Remove a field and its list occurrences, not referenced nodes. |
| `deleteNode` | Delete a node and its owned fields; reject references from other nodes and deletion of the project root. |

Changing a node's title is `setField`, not `renameField`. Copying an occurrence
is not cloning a node or subtree. The supported subset remains
string/text/reference values and lists of those. `setField` requires the existing
type to match; replacing a type requires an explicit `removeField` followed by
creation. That replacement gets a new identity.

Address occurrences by entry id. Destinations contain `nodeId`, `key`, and
`beforeItemId`: a stable neighboring occurrence id, or `null` to append.
Missing or misplaced anchors reject rather than silently appending. A same-list
move computes its new position excluding the moving occurrence; using itself
as an anchor rejects. Only the moved row's location changes. Key exhaustion
at the schema's 64-character limit rejects; rebalancing is not implemented.

Callers supply new node ids. New fields, list headers, inserted occurrences,
and copies may receive caller-supplied entry ids or allocate UUIDs during the
operation. Accepted creation results report ids and operation indices.
Later operations can reference caller-supplied ids within the same batch.
IDs allocated by a rolled-back batch are not promised on retry.

Submit a nonempty ordered batch against a turn and expected state version.
All operations succeed together or none take effect. Each successful batch
advances the version, even if its net content effect is empty.

```typescript
const gateway = new Gateway(db, { database: 'semantic', branch: 'main' });
const turn = await gateway.open('author');
const edited = await gateway.apply(request(turn), [
  {
    op: 'setField',
    field: { nodeId: sceneId, key: 'title' },
    value: { type: 'string', value: 'Arrival in the Fog' },
  },
  {
    op: 'moveItem',
    itemId,
    destination: { nodeId: otherSceneId, key: 'children', beforeItemId: null },
  },
]);
await gateway.save(request(edited.turn), 'Move the clue');
```

Local operation preconditions and unique SQL locations must hold at each step.
Reference existence, list/children shape, and hierarchy acyclicity are checked
on the final graph, allowing a reference to a node created later in the batch.
Deletion still requires removing external incoming references first.
Failures propagate to the caller; none are converted into successful no-ops.

## Concurrency and transaction boundary

- Route every application mutation through one gateway, including versioned
  commits, turn abandonment, and ownership transitions.
- Validate that the selected turn is open, the caller owns it, and the connection
  targets its branch. Do not equate holding a database lock with authorization.
- Serialize mutation batches per turn branch. Check ownership and the expected
  version inside the protected operation, not only before entering it.
- Start with coarse stale-request rejection: two batches using the same version
  cannot both succeed. Serialization alone does not make old read-based intent
  current. Do not automatically replay a stale batch.
- Apply content changes and advance the state version atomically in one SQL
  transaction.
- Keep each SQL batch commit distinct from the versioned Dolt turn commit.
  Exercise recovery between these steps.

The implementation uses a server-local named advisory lock keyed by logical
database and branch, shared by every gateway method. Separate connections
coordinate through Dolt rather than a process-local queue. Use idle dedicated
connections with one operation at a time per connection; this is not a pool
integration or a multi-server protocol. Authentication is not implemented:
the caller's actor string is trusted input for exercising ownership rules.

`edit_turn` holds one current turn per branch: UUID turn id, database/branch
binding, owner, UUID state version, status, base HEAD, and save metadata.
Versions are opaque tokens, not counters. They survive SQL commits and restart.
Ownership transfer and abandonment advance the version; opening another turn
allocates a new turn id and version. An inherited turn cannot be edited on
another branch; a saved turn can be followed by a newly opened local turn.
`handoff` transfers the owner within an open turn, not the application's full
save-and-start-next-turn workflow.

**Every writer must use this gateway protocol.** Direct SQL inspection is
allowed, but arbitrary content writes bypassing it are unsupported, even if
they finish before the next request: this spike does not compare the whole
working image or detect such writes through its version token. An unexpected
HEAD change during an open turn is detected. The earlier hydration API uses
a different lock and must not write concurrently with this API. This is a
deliberately narrower guarantee than the Immer spike's full-image stale check.

### Save and recovery

`save` holds the branch lock across two distinct durability steps:

1. A SQL transaction seals the turn with a fresh version, commit message, and
   expected parent HEAD. The turn is now read-only; its seal is durable in the
   working state, but is not yet a versioned Dolt commit.
2. Stage and Dolt-commit the content together with that seal. The seal's exact
   turn/version marker in HEAD identifies a completed save.

The SQL row stores `sealed`; reads report `saving` before the marker is in HEAD
and `saved` afterward. No post-commit metadata update dirties a successful save.
`prepareSave` and `finishSave` expose the same boundary for recovery tests.
After interruption, inspect the turn and finish its pending save explicitly.
Repeated `finishSave` for that same current sealed version recognizes the
committed marker and does not create another commit. An unexpected HEAD
without the marker rejects.

This is not a general exactly-once protocol: retrying an old batch or the whole
`save` request is not deduplicated. A lost response requires inspection, and a
newer turn makes older requests invalid. Tests stop/restart the server at the
exposed boundaries; they do not simulate power loss, partial storage failure,
or every possible network interruption.

`abandon` is allowed only on an open turn. It atomically restores `node` and
`entry` from that turn's base revision and records a fresh abandoned version,
without advancing HEAD. Turn metadata remains a working-state change. A pending
sealed save must be finished, not abandoned through this prototype.

## Demonstration and success criteria

1. Reuse the small story fixture: rename a scene, edit shared prose, move a beat,
   and copy a reference through semantic operations. Assert final state, stable
   move identity, fresh copy identity, and unchanged unrelated rows.
2. Exercise repeated values, reordering, a field rename, and a multi-operation
   batch that refers to newly created content. Verify ordering and unique
   locations without rewriting every sibling.
3. Reject dangling references, hierarchy cycles, invalid anchors, and unsafe
   deletion. Validate the final batch graph and define which intermediate
   conditions must also hold.
4. Force a database failure after an earlier write; verify full rollback,
   unchanged version, released coordination resources, and a subsequent valid edit.
5. Submit competing batches from the same version; exactly one succeeds and
   the other rejects as stale. Reject wrong-owner, closed-turn, and wrong-branch
   requests without content changes.
6. Save a turn and restart the server; verify acknowledged content, version
   behavior, and history. Inject failure around the SQL/Dolt commit boundary
   and document recovery, including any unresolved outcome ambiguity.
7. Print readable operation summaries, resulting JSON, and actual Dolt row
   diffs. Compare the implementation's complexity and guarantees with the
   Immer baseline; do not assume semantic operations are automatically faster.

## Findings and limitations

- **Explicit intent simplified content persistence.** A move looks up its
  destination neighbors and updates one entry. A copy inserts one entry.
  Renaming a field preserves its header and item ids. No whole-state comparison,
  Immer recipe, patch translation, or longest-increasing-subsequence inference
  is needed. The same four-edit scenario produces the same three modified rows
  and one added row as the earlier demo.
- **Known intent does not remove validation.** Writes avoid hydrating all prose,
  but final validation still performs graph-wide SQL checks and reads hierarchy
  edges for cycle detection. This is not a measured large-manuscript optimization.
- **Concurrency became a protocol, not an inferred snapshot comparison.**
  Durable versions plus branch locks yield one success and one stale rejection
  for competing batches. Ownership, wrong branches, old turns, and closed turns
  reject explicitly. The gateway must control all writes; arbitrary SQL editing
  has less protection here than in the earlier full-image stale check.
- **Atomic SQL editing is not atomic turn saving.** The seal/commit marker
  makes the tested interrupted-save and repeated-finish cases recoverable,
  while preserving a clean successful save. It does not provide general
  exactly-once requests or prove crash safety for all storage/network failures.
- **Lifecycle metadata is deliberately small.** One current-turn row is
  versioned with saved content. Opening another turn replaces it; this is not
  a separate durable audit log for abandoned turns, an operation log, a job
  system, or production timeline promotion. Schema is assumed fixed.
- **The vocabulary is intentionally incomplete.** Editing a scalar list item
  in place, moving fields between nodes, cloning subtrees, undo, and semantic
  merge are not implemented. Further operations should be driven by scenarios,
  not by accepting arbitrary state mutations again.

The next useful experiment is semantic merge on this stable-entry schema:
competing moves, delete-versus-edit, and independently created fields at the
same location, including graph validation after a clean row merge. Manuscript
measurements should precede a decision about scoped validation/loading; deeper
turn recovery should follow an agreed deployment and retry model.

## Scope and reuse

This package reuses the existing schema, fixture, model/read validators, and
Dolt lifecycle/commit helpers without extracting a new shared framework.
The earlier spike implementations and regression coverage remain intact.

Normalized snapshots remain useful for reads, assertions, and JSON inspection.
The reused model has an Immer type import, but this write path does not use
Immer at runtime or accept arbitrary state recipes as its contract.

HTTP, UI, agent integration, automatic retries, request deduplication,
subtree cloning, scoped merge resolution, full field-type coverage, and
manuscript-scale benchmarking are out of scope. In particular, do not claim
exactly-once behavior after a lost response. Record findings here and summarize
the next experiment in the [spike journal](../README.md#storage-and-editing-journal).
