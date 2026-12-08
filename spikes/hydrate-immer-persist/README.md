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
  Shared references must not duplicate nodes or create aliased/cyclic
  JavaScript objects inside Immer state.
- Preserve the information needed to reconstruct the SQL rows, including
  string versus text types, empty-list headers, and ordering keys. The
  existing spike's `readStory` is a readable projection, not a lossless format.
- A nested tree can be a derived presentation; it should not be the only
  authoritative representation of the underlying graph.
- Read from one consistent revision or transaction snapshot so hydration
  cannot combine nodes and fields from different moments.

### Editing and persistence

- Use Immer to produce next state and patches without mutating the base.
- Do not assume one Immer patch equals one SQL statement or one semantic
  story operation. Array indices are not stable database identities, and
  Immer patches are not guaranteed to be minimal.
- First establish a simple before/after comparison by stable node and field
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
   including field types and ordering metadata.
2. Rename a scene and edit prose through Immer. Assert clear expected-state
   objects, then reload from Dolt and compare.
3. Move a beat between scenes. Verify stable identity, intended child order,
   and unchanged keys for unaffected siblings.
4. Edit a node referenced from multiple places. Verify it remains one node
   and all references still target that identity.
5. Reject an invalid edit and force a persistence failure; verify neither
   can leave a partially changed database.
6. Attempt persistence after another writer changes the base. Cover both an
   advanced Dolt HEAD and working-state changes without a new Dolt commit.
   Reject stale edits explicitly rather than silently overwriting new work.
7. Print deterministic before/after JSON and a text diff, alongside Immer
   patches and the resulting SQL-row changes.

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
