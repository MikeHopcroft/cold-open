# Semantic operations

**Status: planned experiment; no implementation yet.**

Explore a small, directly callable TypeScript editing API with explicit semantic
operations and atomic batches. Test whether known operation intent simplifies
persistence and concurrency compared with unrestricted state editing.

Build on the stable-entry schema and verified storage behavior from
[Hydrate -> Immer -> Persist](../hydrate-immer-persist/README.md) and
[Dolt story tree](../dolt-story-tree/README.md). Preserve both experiments as
working baselines. This is not an adopted application architecture.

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

## Proposed editing contract

Start with these distinctions; refine names through executable scenarios:

| Operation | Meaning |
|---|---|
| `createNode` | Create content with a new node identity. |
| `setField` | Assign a typed scalar/reference field value, preserving an existing field row's identity. |
| `renameField` | Change a field key while preserving its header and item identities; reject an occupied destination key. |
| `insertItem` | Insert a new list occurrence with a fresh entry id. |
| `moveItem` | Move an existing occurrence within or between lists, preserving its entry id and value. |
| `copyItem` | Create a fresh occurrence with the same value; a reference still targets the same node. |
| `removeItem` | Remove an occurrence, not its referenced node. |
| `removeField` | Remove a field and its list occurrences, not referenced nodes. |
| `deleteNode` | Delete a node and its owned fields; initially reject incoming references and deletion of the project root. |

Changing a node's title is `setField`, not `renameField`. Copying an occurrence
is not cloning a node or subtree. Start with the earlier spike's typed
string/text/reference/list subset; define list-field creation explicitly.
Cross-type replacement rules must be explicit, not inferred from arbitrary
JavaScript assignments.

Address occurrences by entry id, and insertion destinations by owner, field,
and a stable neighboring occurrence id rather than a transient array index.
Define an explicit append form. Reject missing or misplaced anchors rather
than silently appending. Specify same-list move behavior and identity allocation
before implementation.

Submit an ordered batch against a turn and expected state version. Later
operations may use identities created earlier in the batch. All operations
succeed together or none take effect. Return the resulting version and created
identities; report failures explicitly. This is initially a TypeScript API,
not an HTTP service.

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
  transaction. Define the version's storage, lifetime, and behavior across
  restart, branch changes, and turn transitions before relying on it.
- Keep each SQL batch commit distinct from the versioned Dolt turn commit.
  Exercise the explicit save/end-turn boundary and failure between these steps.

Choose the smallest coordination mechanism that covers the tested deployment.
A process-local queue only coordinates that process; server advisory locks only
coordinate writers that honor them. State the supported writer topology.
Direct SQL inspection is allowed, but arbitrary direct SQL writes or Dolt
commands racing the gateway are outside the guarantee unless they participate
in the same protocol. Do not claim a version token detects bypass writes unless
the implementation actually verifies them.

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

## Scope and reuse

Reuse the existing schema, fixture, and Dolt lifecycle helpers where clean.
Extract shared code only when both experiments genuinely need it. Keep the
earlier spikes' implementations and regression coverage intact.

Normalized snapshots remain useful for reads, assertions, and JSON inspection.
Immer may be an internal convenience, but arbitrary Immer recipes and patches
are not the authoritative write contract for this experiment.

HTTP, UI, agent integration, automatic retries, request deduplication,
subtree cloning, scoped merge resolution, full field-type coverage, and
manuscript-scale benchmarking are out of scope. In particular, do not claim
exactly-once behavior after a lost response. Record findings here and summarize
the next experiment in the [spike journal](../README.md#storage-and-editing-journal).
