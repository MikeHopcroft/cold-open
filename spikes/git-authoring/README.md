# Git-native collaborative authoring

**Status: planned experiment. This folder contains the scenario and implementation
plan only; no runner, fixture repository, tests, or agent integration exists yet.**

Test whether an ordinary Git repository can support ColdOpen's authoring
workflow with less application machinery and a better agent experience than
a database-backed graph presented through custom tools.

Start from the experience an author and a coding agent already understand:
folders, text files, search, replacement, Git diffs, commits and branches.
Add a manuscript UI, type guides, proposals, passage annotations and turn
coordination. Do not first encode the existing Dolt schema into Git files.

## What this experiment should establish

- Can the agent understand an author's preceding turn from its response,
  changed-file summary, patches and a few focused reads?
- Can edited proposal fragments and passage annotations participate naturally
  in that workflow?
- Can each turn preserve the manuscript state, conversation and annotations
  needed to understand it later?
- Can concurrent author/agent contributions usually be integrated without
  interrupting the author, with explicit escalation for genuine ambiguity?
- Does Git actually reduce implementation complexity and agent context use?

This is one cohesive experiment, not a port of every Dolt spike. Reuse relevant
fixtures, assertions and text/annotation logic where useful. Compare outcomes
and service responsibilities, not whether the implementations have matching APIs.

## How Git will be invoked

The planned TypeScript runner will invoke the installed **Git CLI** through
Node's `child_process.spawn` or `execFile`, with argument arrays, an explicit
working directory and no command shell. There is no Git server or GitHub
dependency, and no embedded Git library is required for the initial experiment.

Use native Git operations rather than recreate them:

| Purpose | Git capability |
|---|---|
| Current changes | `status`, including untracked files |
| Preceding turn | `diff --name-status`, `diff --find-renames`, `show` |
| Record a turn | `add`, `commit` |
| Isolate concurrent work | `branch`, `worktree` |
| Inspect history | `log`, `show`, comparisons between explicit commit IDs |
| Integrate contributions | Fast-forward when possible; otherwise `merge` or `cherry-pick` |

Use `--no-pager`, disable external diff/textconv execution for programmatic
diff reads, and use NUL-delimited filename output when parsing paths. Treat
document text and filenames as data, not shell fragments. Handle nonzero exit
statuses explicitly: a merge conflict or a diff command's documented status
must not be mistaken for either unexplained failure or success.

The runner will configure synthetic author/agent identities and deterministic
text settings **only in its generated repositories**. It will not change global
Git configuration, use credentials, install hooks, or configure a remote.
Fixture hooks/signing must not invoke unrelated user integrations.

For the agent-facing experiment, preserve familiar filesystem and Git tools.
The service may resolve annotation links and coordinate turns, but it should
not require a new tool vocabulary for ordinary listing, search, diff and edits.
Live-agent evaluation requires an explicitly configured permitted integration.
Deterministic tests must not depend on model access.

## Where repositories will live

The source and synthetic fixture definitions will live in this spike folder.
Generated repositories will live **outside the ColdOpen checkout**, in a fresh
OS temporary directory allocated for each run:

```text
<OS temporary directory>\
  cold-open-git-authoring-<unique suffix>\
    project\                     Ordinary Git repository and integration checkout
    worktrees\
      author-<turn-id>\           Author's isolated turn checkout
      agent-<turn-id>\            Agent's isolated turn checkout
      integration-<attempt-id>\   When a trial integration is needed
```

On Windows, the parent directory is obtained from `os.tmpdir()`, not from a
hard-coded username or path. The eventual demo should print and preserve its
exact run path for inspection. Automated tests should clean up only the exact
repositories and worktrees they created; failed runs should report enough
location information to inspect the failure.

No nested Git repository will be created inside this checkout. Do not run
fixture commits, branch changes, merges or cleanup against ColdOpen itself.
All initial experiments are local and synthetic; hosting, sync and production
storage locations are separate decisions.

## Candidate author-visible layout

Keep meaningful filesystem paths. A starting fixture might look like:

```text
project\
  manuscript\
    Act One\
      act.json
      Arrival\
        scene.json
        prose.md
      Harbour Watch\
        scene.json
        prose.md
      Warehouse\
        scene.json
        prose.md
    Act Two\
      act.json
      Crossing\
        scene.json
        prose.md
      Lighthouse\
        scene.json
        prose.md
      Departure\
        scene.json
        prose.md
  proposals\
  .cold-open\
    type-guides\
    annotations\
    turns\
```

These are proposed fixture paths, not files that exist yet. The act records
can express child order and other properties; scene records can hold stable
identity, type-guide association and arbitrary author-defined fields.

Separate prose files are a useful starting point for native line diffs.
Node content may instead be JSON, including interior-node properties and
fields besides prose. Evaluate that choice where it affects editing and diff
quality; do not assume JSON is incompatible with Git or design a second
storage framework before the scenario works.

UUIDv7 identities, where needed for annotation continuity and durable fragment
references, belong in metadata. Filenames need not become opaque UUIDs.
Use realistic opaque identities in measurements, not semantic fixture IDs
that artificially make agent output easier to understand.

## Scenario

### 0. Start with a readable repository

Create and commit a small play, **The Salt House**, with the two acts and six
scenes above. Give each scene enough prose, approximately 8-15 lines, for
context reads and small line diffs to be meaningful.

Arrival's proposed initial prose is:

```text
Mara left the ferry before dawn.
Salt dried white on her sleeves.
Fog at the gate.
Fog at the door.
A lamp burned behind the glass.
Inside, the bell was silent.
She set the letter on the step.
No footsteps answered.
Somewhere inland, a dog barked.
The ferryman cast off without waiting.
She raised her hand to the knocker.
From the upper window, a curtain moved.
```

The other scenes should have distinct, readable content rather than repeated
padding. Include type guides explaining the role of acts, scenes, prose,
ordering and proposal fragments. Record an initial conversation/turn so the
first author turn has an explicit predecessor.

### 1. The author takes a turn

Starting from that accepted state, the author:

1. Edits Arrival's body, including replacing "Fog at the door." with
   "The door opens."
2. Moves Harbour Watch from Act One to Act Two, immediately before Lighthouse.
3. Deletes Warehouse.
4. Annotates the passage "She set the letter on the step." in the edited
   Arrival scene, asking that Mara retain the letter until she hears the bell.
5. Writes a response to the agent containing an embedded reference to the
   annotation, for example:

   > I opened the door sooner, moved Harbour Watch before Lighthouse, and
   > removed Warehouse. Please address [my note](annotation:<annotation-id>),
   > keeping Mara's hesitation.

The link syntax is illustrative. The service must give it an unambiguous
meaning and resolve it against the response's associated version, not guess
from the latest text or current filenames.

Commit the author's turn with its response, annotation records, content and
ordering changes. Verify that only intended paths changed and that the moved
scene retained the identity needed by the platform.

### 2. The agent responds to that turn

Give the agent the author's response and a native changed-file summary for
the preceding accepted turn. Make the actual patches available without
preloading the whole repository.

The agent then:

1. Reads the author's response and resolves the embedded annotation reference.
2. Explores the author's changes using Git diffs and ordinary listing,
   search and focused file reads.
3. Confirms Harbour Watch's location and Warehouse's absence in the current
   state without treating every changed pathname as a separate author action.
4. Edits Arrival so Mara keeps the letter until the bell, preserving the
   requested hesitation and the author's other changes.
5. Removes the addressed annotation from the current active annotation set.
6. Composes a response describing its changes, with useful references.
7. Completes and commits the turn, including a concise turn description.

The old annotation and its source text must remain inspectable at the author's
commit. Removing an active annotation must not break its reference when reading
the historical response in that historical context.

Verify the agent turn changes only its intended prose/annotation/turn records;
the scene move and deletion made by the author remain intact.

### 3. Proposals and edited fragments

Continue the workflow:

1. The agent offers four alternative fragments for a later passage.
2. The author edits and annotates one, then responds, "Use option 1, including
   my edits."
3. The next agent turn adopts the edited option, addresses the annotation and
   reports the result.

The agent chooses descriptive fragment names and organization under the
service-allocated proposal area, following the type guide. The service
coordinates proposal ownership, collisions and durable references. The author
can rename or reorganize fragments without silently retargeting old links.

Adoption may be an ordinary content edit; it need not be represented as a
Git merge. Do not expose passage-sharing machinery merely to implement options.

### 4. Concurrent author and agent contributions

Branch from the same accepted state into isolated worktrees and exercise:

- Author and agent editing different files.
- Author and agent editing separate passages of the same prose file.
- Overlapping edits that require a semantic choice.
- Two agents contributing to different parts of the manuscript.
- Annotations affected by edits and moves during integration.

Git performs mechanical integration. The service validates structure and
annotation state. The agent handles soft conflicts with the type guides and
conversation as context, asking the author when the intended outcome is
genuinely ambiguous.

Aim for mostly invisible integration, not silent overwrites or success-shaped
fallbacks. A conflict-free Git merge still needs application validation.
Publish accepted results only after validation; retain failed attempts for
explicit resolution rather than partially accepting them.

### 5. Turn history, merging and cherry-picking

- Diff any two completed turns and show their descriptions and responses.
- Ask "How did we get this idea?" and find the introducing content and the
  contemporary conversation, not just its latest location.
- Merge a useful contribution from another line of work.
- Cherry-pick a self-contained contribution.
- Exercise a contribution with dependencies or annotation conflicts: resolve
  them explicitly rather than claiming arbitrary cherry-picks are independent.

Keep manuscript changes distinguishable from proposal and conversation
bookkeeping. Decide explicitly what a selective contribution imports; it
must not silently adopt unrelated conversation or change turn ancestry.

## Turn and integration boundaries

Start with a branch per turn and a separate working checkout for each writer.
Keep completed turn references durable. Detached worktrees are an alternative,
but their commits still need durable references for history and recovery.
Never use an unreferenced detached HEAD as the only record of a turn.

Each turn records its starting commit and predecessor. Completion records its
response, accepted changes and description together in a final commit.
The service records that final commit through a durable Git reference; a file
inside a commit cannot contain that same commit's own final hash.

Sequential turns based on the latest accepted state should fast-forward.
Divergent turns require integration, serialized by the service with a check
that the accepted head has not changed. Record source-turn and integration
relationships so "the preceding turn's changes" is an explicit comparison,
not an assumption that it always means `HEAD~1` after a merge.

Author edits during an agent turn are supported as another isolated
contribution, not concurrent mutation of the agent's working directory.
The exact acceptance/recovery protocol is part of the experiment, not a
production guarantee established by this README.

## Annotation and identity responsibilities

Reuse the precise text-change and conservative anchor-mapping work from
[Text editing and annotation tracking](../text-editing-annotations/README.md)
where it applies. Neither Git nor Dolt automatically supplies passage semantics.

The platform may need stable identities and explicit edit information to
preserve annotations. Ordinary author/agent output should emphasize current
content, meaningful paths and recent changes, not require understanding every
internal identity transition.

Do not treat Git's similarity-based rename detection as an authoritative
annotation-mapping mechanism. Test the metadata and service behavior that
actually preserve attachment, including deletion, replacement and ambiguous
cross-branch edits. An unresolved anchor must be reported, not silently moved
to a plausible-looking passage.

## Evidence and success criteria

First implement deterministic tests and an assertion-backed demo. They should
exercise the same turn operations a UI or model would invoke, without claiming
that scripted actions demonstrate live agent comprehension.

Record:

- Exact before/after content, ordered scene structure and allowed changed paths.
- Annotation attachment, removal and historical-link resolution.
- Commit ancestry, turn descriptions and response retrieval after reopening
  a preserved fixture repository.
- Actual native summaries/patches and tool-read sequences, including untracked
  new proposal files.
- Serialized bytes and, when available, tokens with a named tokenizer.
  Include metadata and follow-up reads rather than only the smallest patch.
- Mechanical versus agent-resolved merges, author escalations and validation
  failures, including failed integration attempts.
- Which service responsibilities and dependencies remain compared with the
  Dolt experiments.

Then, when permitted model access is available, run the agent steps with the
same starting state and author response. Grade final content, forbidden edits,
annotation handling, tool calls, cost and latency. Do not infer model quality
from deterministic tests or assume familiar tools guarantee success.

## Scope and next decision

This spike does not require a finished UI, remote hosting, multiple machines,
production authorization, a universal graph serialization, or parallel ports
of the existing Dolt packages. Headless author edits are sufficient initially,
provided they use the intended text/annotation behavior.

Related experiments:

- [Dolt story tree](../dolt-story-tree/README.md): branch and merge baseline.
- [Semantic operations](../semantic-operations/README.md): ownership, atomicity
  and turn/recovery questions, not a required Git API.
- [Graph history](../graph-history/README.md): historical comparison scenarios.
- [Tree and patch proposal](../graph-representation/WALKTHROUGH3.md): readable
  context and computed patches; the Git-native experience is the baseline
  against which custom reports must justify themselves.

**Next:** implement scenarios 0-2 first, then proposals, concurrency and history
reuse. Use the resulting evidence to decide whether Git remains simpler for
these product workflows or whether concrete querying/integrity requirements
justify a versioned database. This plan does not select a production backend.
