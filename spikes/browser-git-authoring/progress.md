# Stage 3 commit plan (historical)

**Status: completed.** This was the plan for splitting stage 3 into commits.
Every commit landed, in a somewhat different order, with later additions; see
the [README's progress log](README.md#progress-log) and [findings](findings.md).

Here's how I'd split section 3 into reviewable commits. Each one runs on its own, has focused tests, and updates the stage 3 status in the README, so the docs never fall behind the code.

#	Commit	Contents	Tests / acceptance
0	Migrate fixture to identity storage	Move the 31 scene texts to files/<shard>/<id>/text.txt, bump $format to 2 in schema.ts, update the file-path resolution in fixture.test.ts, and clear the "migration pending" notes	Existing fixture and workspace tests pass. Git displays the 31 moves cleanly.
1	Project model and validator	New project.ts: load project.json plus files into memory and write them back; parse addresses into the four kinds; validate the whole project (unique IDs and slugs, $file rules, address limits, reserved names)	The fixture round-trips byte for byte. Deliberately broken projects are rejected with the offending address.
2	Read tools	New api.ts: outline, read, search, more, describe, plus revisions, truncation, cursors, the error format and presentation order	The api.md examples become assertions (the "polite" match at range 331, lines 8–12, truncation totals). Cursors from another revision are rejected.
3	Write journal	New journal.ts: write blobs, publish the journal, apply files, replay on reopen. Writes and deletions are confined to files/ and project.json inside the owned workspace	A failure injected at each step recovers to the previous batch or the new one, never a mix. Atomic rename is checked on native and in-memory storage. Review gate, like the stage 2 cleanup review, because this code writes and deletes files.
4	Edit engine and text operations	edit batches: addresses resolved against the starting revision, operations applied in order, validation on the final state, dryRun; plus replaceText, setField and retitle, all writing through the journal	Scenario steps 2 and 4. Stale revisions and ambiguous matches are rejected, and a failed batch leaves no trace.
5	Changes, status, commit, history	Add the @codemirror/merge dependency; compare snapshots by $id using isomorphic-git's tree walk; produce line hunks and word changes; status, commit, history	Scenario step 1 end to end: an edit's changes output matches api.md, including words. A commit's parent and changed files are correct.
6	Annotations	Adapt text.ts and add @codemirror/state; annotate with all four target forms; annotation remapping inside text operations; read lists annotations; changes reports annotation effects	Scenario step 3, plus the earlier spike's boundary, partial-replacement and detachment cases.
7	Slugs	freshenSlug, setSlug, swaps, collision checks, path limits for all descendants	Scenario steps 5 and 6. Errors include the derived slug.
8	Structure	insert with labels, move with through, remove (deleting the node's files and any empty shard folder)	Scenario step 7. The api.md restructuring example works, every node keeps its $id, and dryRun lists files created and deleted.
9	Close out stage 3	Mark operations as implemented in api.md, update the plan status, record measurements and limitations in the README	All stage 3 acceptance criteria in the plan are met.

