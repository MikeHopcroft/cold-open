# Hydrate -> Immer -> Persist

**Status: proposed experiment; not implemented.**

Explore editing an entire story snapshot as JSON-compatible JavaScript state
with Immer, then persisting the intended changes to Dolt. The aim is to express
story operations and tests without making each caller manipulate SQL rows.

Build on the verified storage behavior in the
[Dolt story-tree spike](../dolt-story-tree/README.md), informed by the
[evolving design](../../docs/design.md). This is not a production architecture
commitment.

## Questions

- Can hydration and persistence round-trip a story without losing identity,
  field types, references, or ordering metadata?
- Do stable entry ids make repeated list values and moves easier to track
  without coupling identity to a parent or position?
- Can tests describe meaningful edits as ordinary JavaScript operations?
- How should Immer patches map to minimal row changes, especially for moves?
- How do we reject edits based on a snapshot that is no longer current?
- Are deterministic JSON snapshots and text diffs useful for inspecting edits?

## Proposed architecture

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

### Stable entry identity and proposed storage

Implement this proposal in the new experiment, leaving the completed SQL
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
  field_key  VARCHAR(128) NOT NULL,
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

This is a spike design to test, not an adopted replacement for the schema in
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

Deliver a repeatable assertion-backed demo, focused tests, setup/run
instructions, and findings about representation, patch translation, and
limitations. Reuse the earlier spike's fixture and server setup where useful;
do not introduce a general framework just to share a few helpers.

Raw session isolation and bounded merge mechanics belong in the
[Dolt story-tree spike](../dolt-story-tree/README.md). This experiment can
later express those scenarios through the editing interface, without
replacing their lower-level regression coverage.

UI, agents, lazy loading, automatic conflict resolution, production connection
pools, schema generation, external blob storage, and manuscript-scale
benchmarking are out of scope.
