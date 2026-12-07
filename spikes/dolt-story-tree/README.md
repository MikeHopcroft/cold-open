# Dolt story tree

Explore whether Dolt supports a practical story-editing lifecycle and a small
story data model, informed by the [evolving design](../../docs/design.md).
This is an experiment, not a production architecture commitment.

## Scope

Demonstrate cloning, branching, editing, committing, useful diffs, and historical
reads. Also test fields, references, and ordered children rather than only
exercising Dolt commands.

Here, cloning means a separate local Dolt database with shared history, not
duplicating story nodes within the data model. Branching creates an alternate
timeline within a database; node identities remain stable across timelines.

## Architecture

A standalone TypeScript demo, isolated from the web application:

```text
Demo runner and assertions
           |
Small story operations
           |
MySQL client library
           |
Local dolt sql-server
           |
Original and cloned Dolt databases
```

- Use a MySQL-compatible client for parameterized queries and persistent
  sessions. Exercise Dolt's SQL procedures and system tables for version
  control, not subprocess output parsing.
- Use the Dolt CLI for server startup and setup where convenient. Manage the
  spike's own server explicitly: bind to loopback, check readiness, and stop it
  when the run finishes, including on failure.
- Give each run a fresh working directory and avoid modifying existing
  databases. Preserve the resulting databases for inspection and print their
  locations.
- Use two tables: nodes for stable identity and kind, and fields for scalar
  values, references, and ordered list items. Store fields as separate rows
  so unrelated field changes can produce focused diffs.
- Store prose directly in Dolt for self-contained snapshots and clones. This
  does not settle whether the application should use an external blob store.
- Implement only the story operations needed by the demo: seed, read at a
  revision, update a field, and move a beat. Assemble ordinary JavaScript
  objects for assertions and readable output; no general graph framework,
  Immer layer, or lazy-loading infrastructure.

## Demonstration and success criteria

Use a project containing two scenes and a few ordered beats.

1. Seed and commit the story, recording the initial revision.
2. Clone the database locally and verify that the story and initial history
   are available in the clone.
3. Create an alternate timeline in the clone.
4. Edit prose, rename a scene, and move a beat between scenes.
5. Inspect the diff and commit the changes.
6. Assert that the original database and the clone's original timeline remain
   unchanged, while the alternate timeline contains exactly the intended edits.
7. Reconstruct the initial and edited stories from their commit revisions and
   read both histories.
8. Branch from the initial revision and verify that it restores that story
   state without changing the existing timelines.

The repeatable runner must fail explicitly on failed assertions or database
errors. Verify stable node identities, reference integrity, and child order,
not just successful SQL execution. Inspect whether diffs clearly identify
field changes and structural moves.

Deliver the runnable demo, setup/run instructions, and a short findings summary,
including limitations and any awkwardness in the model or SQL interface.

## Out of scope

UI, agents, authentication, production infrastructure, concurrent editing,
merging, external blob storage, and manuscript-scale performance testing.

## Implementation size

Aim for one cohesive implementation commit containing the minimal database
setup, model, demo, assertions, and run instructions. Chunk the work only if
setup or data-model findings require a substantial independent experiment.
