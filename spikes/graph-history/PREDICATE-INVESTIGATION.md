# Dolt diff predicate correctness investigation

**Status: reproducible SQL result anomaly on Dolt 2.8.0; upstream diagnosis
and fix remain open. No upstream issue has been filed by this experiment.**

## Finding

A redundant `to_commit IN (...)` filter changes the multiset of rows returned
by `dolt_diff_entry` after a two-parent merge. It can duplicate or omit the
side-branch edit. This survives fresh connections and server restarts and
reproduces with one table containing two rows, without our graph schema,
history adapter, CTE, join, JSON_TABLE, or `AS OF`.

This is strong evidence of a Dolt query-correctness bug, not just an application
history-policy disagreement. The exact faulty implementation component is not
established. We have no evidence of persisted data corruption: this investigation
concerns SELECT results.

The public [release listing](https://github.com/dolthub/dolt/releases) and latest
release API both identified **2.8.0** as the latest stable release when checked
on December 9, 2026. That is already our tested version. No newer stable release
was available for a second-version comparison; older releases and development
builds were not tested. A later API request for prior releases was rate-limited.

## Minimal history and expected answer

```text
       A ---- M
      /      /
     S ---- B
```

- `S`: create `entry` with rows 1 and 2.
- `A`: update row 2 on main.
- `B`: update row 1 on side.
- `M`: merge side into main, with first parent `A`.

For row 1, the unfiltered native history returns:

1. Creation at `S`, relative to the empty initial database.
2. Modification at `B`, relative to `S`.
3. Modification at `M`, relative to `A`.

The last two represent the same content arriving in different comparisons.
They are expected, distinct parent/child pairs. Returning the **same pair and
row twice**, or dropping `S -> B`, is the anomaly.

The two queries differ only by a redundant filter:

```sql
SELECT from_commit, to_commit, from_entry_id, to_entry_id,
       from_text_value, to_text_value, diff_type
FROM dolt_diff_entry
WHERE (from_node_id = 1 OR to_node_id = 1);
```

```sql
SELECT from_commit, to_commit, from_entry_id, to_entry_id,
       from_text_value, to_text_value, diff_type
FROM dolt_diff_entry
WHERE (from_node_id = 1 OR to_node_id = 1)
  AND to_commit IN (@seed, @main, @side, @merge);
```

The list includes every commit that could contribute a row here. Filtering
should therefore change neither row contents nor multiplicity. SQL does not
promise row order, so the harness compares sorted row multisets, not order.

## Reproduce

The complete, standalone SQL setup and queries are in
[predicate-repro.sql](predicate-repro.sql). It creates database `predicate_repro`
and branch `side`; run it only on a fresh isolated Dolt instance. It needs no
application code or pre-existing story data. It does not drop a pre-existing
database to make room.

For automatic isolation and assertions, use the existing graph-history package
dependencies and `DOLT_BIN` setup from the [main README](README.md#run):

```powershell
npm.cmd --prefix spikes\graph-history run typecheck
npm.cmd --prefix spikes\graph-history run repro-predicate -- --sql
npm.cmd --prefix spikes\graph-history run repro-predicate
npm.cmd --prefix spikes\graph-history run investigate-predicate -- C:\temp\predicate-evidence.json
```

Choose an existing output directory. The investigation overwrites the explicitly
supplied evidence file. Without an output argument it writes
`cold-open-predicate-results.json` in the OS temporary directory.

- [predicate-repro.ts](predicate-repro.ts) runs the SQL file with `--sql`, or
  constructs five independent two-row databases using literal-filter queries.
  It prints both result sets and asserts multiset equivalence.
- [predicate-investigation.ts](predicate-investigation.ts) runs the larger
  controlled matrix below. It captures exact formatted SQL, parameters embedded
  as literals, setup transcripts, commit hashes, expected/actual rows, versions,
  failure counts, and execution plans. Full-schema setup delegates to the
  existing fixture; its transcript notes that dependency. The minimal setup
  transcript contains the actual creation/mutation statements.

**On the affected version these reproduction commands intentionally exit
nonzero** after recording unequal results. They are separate from the ordinary
passing history test suite, not expected-failure tests that silently pass if
the behavior changes. A run with no mismatches reports that fact; it does not
establish that every commit graph is unaffected.

Each automatic command uses isolated named temporary directories and owned
loopback servers, stops those servers, and removes fixture databases in `finally`.
Only the selected JSON evidence file persists from the matrix. The standalone
SQL file itself does not manage a server or clean up its database.

## Controlled experiment

On Windows, Node.js 25.6.1, Dolt 2.8.0:

- Two schema shapes: the minimal two-row table, and the original stable-entry
  story fixture.
- Three independently generated histories per shape.
- Two server lifetimes per history: initial run and restart.
- Two connections per lifetime: existing and fresh.
- Two ancestry selections: explicit all-parent pairs and first-parent pairs.
- Five query variants, each repeated ten times in alternating execution order.
- Expected changes derived from endpoint snapshots and independently checked
  against direct `DOLT_DIFF(parent, child, 'entry')` calls.

Variants:

| Variant | Shape |
|---|---|
| `base` | Explicit commit-pair CTE joined to native diffs |
| `in` | Same join plus redundant child-hash `IN` |
| `in-reversed` | Same query with reversed `IN` list |
| `no-join` | Explicit parent/child conditions joined by `OR`, without a CTE/join |
| `no-join-in` | Same `OR` query plus redundant child-hash `IN` |

Final matrix run:

| Scope and variant | Comparisons | Mismatches |
|---|---:|---:|
| All-parent `base`, both shapes | 240 | 0 |
| All-parent `no-join`, both shapes | 240 | 0 |
| All-parent `in`, both shapes | 240 | 240 |
| All-parent `in-reversed`, both shapes | 240 | 240 |
| All-parent `no-join-in`, both shapes | 240 | 240 |
| All first-parent variants, both shapes | 1,200 | 0 |
| **Total** | **2,400** | **720** |

The five-database literal-filter minimal reproduction also failed in **5/5**
attempts. Separately, executing the standalone SQL file returned **3 unfiltered
rows and 4 filtered rows**, duplicating a side-branch comparison.

Earlier matrix runs included both 2-row and 4-row filtered results where 3 were
expected; one independently generated full-schema history was unaffected.
The final matrix's consistent failure should not be read as proof that every
history fails. Outcomes vary between generated histories, but the tested
affected histories retained their result across repetitions, fresh connections,
and server restart. We have not proved why they differ; commit hash/order or
traversal details are hypotheses, not established causes.

## Execution plans and interpretation

The recorded CTE-query plans differ at the native diff source:

```text
Without IN:
  Filter(owner condition)
    Table(dolt_diff_entry)

With IN:
  Filter(owner condition AND to_commit HASH IN (...))
    IndexedTableAccess(dolt_diff_entry)
      index: [dolt_diff_entry.to_commit]
```

The explicit parent/child hash join remains present in both plans. This narrows
the suspected area to indexed native diff access/traversal or its integration
with filter optimization. It does **not** locate a particular source-code bug.
The smaller no-join reproduction demonstrates that JSON_TABLE and our join
logic are not necessary for the failure.

Reversing the IN-list order did not eliminate the failures. DISTINCT would not
be a valid repair: it might hide duplicate rows while leaving omissions intact.

## Impact and next action

The application's experimental `set` history strategy does not include this
extra commit filter, and the ordinary graph-history suite still passes all
10 tests. Its unfiltered source agrees with the independent baselines in this
investigation. That is bounded evidence, not a guarantee of immunity to other
query shapes, automatic plans, schema changes, or future versions.

Do not treat optimized remote history as production-proven yet. Keep the
affected predicate out of the strategy, retain the direct/snapshot oracles,
and prioritize upstream diagnosis before deepening this dependency.

The next step is an upstream bug report containing the standalone SQL file,
Dolt/Node/platform versions, expected three rows versus observed two/four rows,
and the indexed/unindexed plans. No repository code, credentials, or private
story data need be shared; the fixture contains only synthetic data. Filing
or publishing that report is a separate action and has not been performed.
After a fix is available, rerun the matrix and existing history suite before
reconsidering the predicate or upgrading the supported version.
