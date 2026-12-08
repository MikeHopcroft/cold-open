# Dolt story tree

Explore whether Dolt supports a practical story-editing lifecycle and a small
story data model, informed by the [evolving design](../../docs/design.md).
This is an experiment, not a production architecture commitment.

## Scope

Demonstrate cloning, branching, editing, committing, useful diffs, and historical
reads. Also test fields, references, and ordered children rather than only
exercising Dolt commands.

Extend that baseline with branch-pinned SQL sessions, session-local checkout,
reconnection, and three bounded merge cases: independent fields, conflicting
prose, and moving a beat while another branch edits its prose.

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
- Publish the original's committed `main` branch to a local file remote, then
  clone from that remote using SQL. No DoltHub account or network remote is
  needed.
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

UI, agents, authentication, production infrastructure, same-branch write
contention, production connection pools, automatic semantic conflict resolution,
external blob storage, and manuscript-scale performance testing.

## Relationship to other spikes

The original lifecycle demonstration remains regression coverage. Session and
merge tests extend the same SQL-level experiment, not the application API.
Lossless hydration and an Immer-based editing interface are planned separately
in [Hydrate -> Immer -> Persist](../hydrate-immer-persist/README.md).

## Run

Requires Node.js 22.18 or newer, npm, and an installed
[Dolt binary](https://github.com/dolthub/dolt/releases). Validated on Windows
with Node.js 25.6.1, Dolt 2.8.0, and mysql2 3.26.0.

From the repository root in PowerShell:

```powershell
npm.cmd --prefix spikes\dolt-story-tree install
npm.cmd --prefix spikes\dolt-story-tree test
```

Installation uses your configured npm registry, including a supply-chain proxy
if configured. The spike has its own package and dependencies; it does not add
a database dependency to the application or run as part of the application tests.

The runner looks for `dolt` on `PATH`. To use a binary elsewhere, set its
absolute path before running:

```powershell
$env:DOLT_BIN = 'C:\tools\dolt\bin\dolt.exe'
npm.cmd --prefix spikes\dolt-story-tree test
```

`test` runs the spike's typecheck, seven integration tests (two server-lifecycle,
two session-isolation, three merge), and the complete original assertion-backed
demonstration. To run just the demonstration:

```powershell
npm.cmd --prefix spikes\dolt-story-tree run demo
```

To run just the session and merge tests after installing dependencies:

```powershell
node --test spikes\dolt-story-tree\sessions.test.ts spikes\dolt-story-tree\merges.test.ts
```

On other platforms, use `npm` and the platform's path and environment-variable
syntax. No existing MySQL server is required. Each server binds to an available
loopback port, and the client verifies a per-start server identifier before
running the scenario. This local-only demo uses Dolt's default passwordless
`root` account and synthetic content; it is not a production security setup.

Successful output includes the initial revision, four entry-row changes,
original and alternate histories, a historical branch revision, and
`All assertions passed`. Errors produce a nonzero exit code.

Each demo preserves a fresh `cold-open-dolt-*` directory under the OS temporary
directory, containing `original`, `story_clone`, `file-remote`, `server.yaml`,
and `server.log`. The path is printed before startup, including on failure.
Normal completion, caught errors, and handled interrupts stop the spike-owned
server. Integration tests create their own servers and clean up their temporary
fixtures; they do not connect to a manually running inspection server.

To inspect a preserved run, start `dolt sql-server --config` with the printed
directory's `server.yaml`, **using that directory as the working directory**.
The configured port must still be free; change it if necessary. Connect a MySQL
client to `127.0.0.1` with that port and user `root` (empty password).
For example:

```sql
USE story_clone;
SELECT name, hash FROM dolt_branches;
CALL DOLT_CHECKOUT('alternate');
SELECT commit_hash, message FROM dolt_log;
SELECT * FROM entry ORDER BY node_id, field_key, pos;
```

Stop that manually started server yourself before deleting its directory.

## Implementation

- [demo.ts](demo.ts): scenario, exact snapshot/diff assertions, and readable output.
- [story.ts](story.ts): schema, fixture, revision reads, text edits, and transactional
  beat moves.
- [runtime.ts](runtime.ts): isolated server startup, readiness, identity check, and
  shutdown.
- [runtime.test.ts](runtime.test.ts): missing-executable handling and shutdown after
  SQL failure, including committed-data verification after restart.
- [sessions.test.ts](sessions.test.ts): independent branch-pinned sessions,
  simultaneous working edits, commits, reconnects, and session-local checkout.
- [merges.test.ts](merges.test.ts): clean field merges, explicit prose conflict
  handling, and a move combined with an edit to the moved beat.
- [test-support.ts](test-support.ts): isolated seeded test databases and tracked
  SQL connections, reusing the demo's story and server helpers.

The model deliberately implements only a subset of the exploratory design.
`node` stores fixed UUID fixture ids and kinds (`$project`, `scene`, `beat`).
`entry` stores string/text values, references, and reference-list headers/items.
Its primary key is `(node_id, field_key, pos)`; an empty position is a scalar
or list header. Ordered children use sparse, binary-collated ASCII keys (`a`,
`c`), not numeric array indices. Position generation and rebalancing are not
implemented. Type guides, other scalar types, generic graph validation, and
UUID generation are omitted.

Reads hydrate nodes and fields into JavaScript objects with explicit `{ ref }`
references, checking field owners, reference targets, and list headers. Moves
check beat/scene kinds and membership and use one SQL transaction for removal
and insertion. The demo deliberately attempts an occupied destination position
and verifies that the failed insertion rolls back the source deletion. It also
rejects a missing beat and a missing text field.

## Findings

- **SQL is sufficient for the demonstrated lifecycle.** Schema/data operations,
  remote publication, cloning, branching, commits, diffs, and historical reads
  all run through MySQL connections. The lifecycle demo retains one connection;
  the session tests explicitly exercise multiple connections.
- **Local cloning needs a suitable remote store.** Attempting to clone the
  running original's `.dolt/noms` directory failed on Dolt 2.8.0 with
  `cannot create NBS store for directory containing chunk journal`. Publishing
  to a file remote with `DOLT_REMOTE` and `DOLT_PUSH`, then using `DOLT_CLONE`,
  succeeded. The file remote contains the published initial history, not later
  edits made in the clone.
- **Field rows give focused diffs.** Renaming the scene and editing prose each
  modify one row. Moving a beat removes one child-reference row and adds
  another, without changing node identities or renumbering neighboring items.
  Dolt does not label these two changes as one semantic move; that interpretation
  belongs in the application.
- **Prose is a cell-level change.** The text diff exposes complete before/after
  values, not an author-friendly line or passage diff. Keeping prose in Dolt
  makes this example self-contained but does not settle text-storage or merge
  strategy.
- **Isolation and history hold for this scenario.** The original database and
  cloned `main` remain unchanged after alternate-timeline edits. Both snapshots
  can be reconstructed by commit hash. A third timeline can branch and commit
  from the initial revision without changing either existing timeline.
- **Transaction commits and Dolt commits are distinct.** A SQL transaction makes
  the multi-row move atomic; an explicit Dolt commit records the versioned story
  state. The lifecycle tests also verify that a committed marker survives server
  termination after a subsequent SQL error.
- **Branch routing is connection-local.** Two simultaneous connections pinned
  to `story/author` and `story/agent` can change the same field independently.
  Their working reads, commits, and explicitly pinned reconnects retain the
  correct states. Checking out another branch on one connection does not
  switch a second connection that was using the same original branch. These
  results do not prove a connection pool can safely reuse arbitrary session
  state; application code must choose the branch explicitly.
- **Different field rows merge cleanly.** One branch renames a scene while
  another adds notes to that same scene; the merge retains both changes.
  Moving a beat on one branch and editing that beat's prose on the other also
  merges cleanly, preserving identity and child order.
- **Competing prose edits require a decision.** Editing the same text cell on
  two branches produces one entry conflict with inspectable base, ours, and
  theirs values in `dolt_conflicts_entry`. The test explicitly starts a SQL
  transaction and uses `DOLT_MERGE('--no-commit', 'theirs')` so conflicts can be
  inspected before any transaction commit. An unresolved SQL commit is
  rejected and rolls back that merge. Retrying, writing a chosen resolution,
  clearing its conflict row, and committing succeeds. No automatic prose
  reconciliation is implemented.
- **Merge history remains inspectable.** All three cases verify both parents
  of the resulting merge commit, the exact committed story, empty status and
  conflict/violation tables, and unchanged source and initial branches.

These are bounded integration results, not evidence about same-branch races,
all structural conflicts, arbitrary graph invariants, or large manuscripts.
For example, simultaneous incompatible moves of the same beat could require
application-level validation even when row-level merging succeeds.
