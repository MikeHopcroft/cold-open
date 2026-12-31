# Alternatives

This document explores some options for service architecture and storage and is intended as a conversation starter. Ideas in this document do not represent decisions.

The notes up to [Options and Reasons](#options-and-reasons) are the original starting point and are kept as written. The current design is in [collaboration.md](collaboration.md).

## Characteristics

- Authoring client does not require installation. It is a web app. Rationale is that authors are not tech-savvy and eliminating installation, upgrades and managing of storage simplifies things for them.
- Author edits are auth-saved.
- Data loss or corruption is exceedingly rare and usually recoverable. History helps recover from accidental deletion. Use of durable, transactional storage helps make data layer more robust. Scenarios:
  - Accidental delete or overwrite
  - Non-transactional filesystems like LightningFS allow inconsistent or corrupted .git folder.
  - Garbage collection of idle sessions (similar to GitHub Code Spaces)
- Would like to be serverless on the cloud side as much as possible. Don't want to manage per-session storage (attached disks) and lifetimes if at all possible. Don't want to deploy VMs. Would prefer to leverage hosted services like Postgres, blob storage, GitHub, etc.
- Dev inner loop should not be delayed by things like container build and deploy.
- Would rather not shell exec to git cli as this increases the security risk surface area (e.g. path injection). Prefer git libraries over CLI. 
- Would rather not own the agentic loop if at all possible as this prevents me from benefitting from Frontier Lab investments and innovation in agentic loops.

## Conversation History

- Conversational turns are stored in the repo as individual, immutable files with UUID names so that conversations can never generate merge conflicts.

## Turns

- Each author or agent turn corresponds to a commit. This is different than, say, GitHub Copilot, where turns edit the working tree and commits are conscious decisions after a sequence of turns. 
  - ISSUE: One challenge with the commit-per-turn model is how to do merges with an agent that require multiple turns.
- Each turn gets its own branch. This addresses the scenario where the author and an agent are working at the same time, but it does introduce the challenge of merging.
  - ISSUE: we intend to rely on the agent to do most of the heavy lifting when merging, but some merges will require a multi-turn conversation between the author and the agent. How would these work if every turn is a commit?
- ISSUE: who commits the last turn if it was the user? How do they indicate their turn is finished, other than by handing off to the agent? If they don't hand off, how do their changes get committed?
- The rationale for one commit per turn is twofold:
  - Allows one to go back in time, turn-by-turn.
  - Works in the background like autosave.
- If we didn't have one commit per turn, and instead made the commit an intentional act after a sequence of turns
  - We wouldn't be able to see the diffs for an individual turn
  - We might forget to commit
- QUESTION: are there other models to consider here?

## Sessions

- Does a session have affinity to a user, a browser tab, a branch?
- If sessions are associated with browser tabs
  - how does a user reconnect to a session after losing a tab?
  - how are stale sessions garbage collected?

## Tensions
- Single editor per scope, fine scope granularity vs more merges
- Multiple simultaneous editors per scope vs complex live merge heuristics and dealing with distributed systems issues (ordering, lost messages, failures)

## Concurrent Editing

- Do we allow concurrent edits in the same scope (branch) by author + agent, multiple agents, multiple authors?
- Do we allow multiple editing scopes (branches)?

## Client-Server Models

### Client-side Repo in Browser Local Storage

- In this design, all knowledge of edits resides in client until successfully pushed.
- Concurrent edits are handled by keeping every commit in its own branch and requiring frequent merging.
- isomorphic-git with lightning-fs on IndexDB.
- Main repo on github accessed via CORS proxy on service.
- Data can become inconsistent or corrupted if process dies between writing inodes and writing directory. I am not certain, but I suspect that this problem can never be solved with this stack because it is inherently non-transactional. Even if lightning-fs used transactions, my understanding is that IndexDB doesn't flush. I suspect one could detect process restarts after failure by implementing transaction id sentinel files.
- Data can be lost if browser cache is deleted or on browser cleanup of IndexDB.
- Pre-commit changes cannot roam across browsers and tabs.
- Still, the window of time for a failure is low. The tab or process would have to fail between a write and a flush.
- Is a session associated with a browser tab or a user? In the latter case, how do we handle one user with multiple browsers or tabs?
- Does agent loop run in browser or in service?

### Client edits internal, ephemeral data structure and propagates changes to server

- in this design, the client-side data structure is the source of truth until synced to the service.
- client-side data structure could still be lightning-fs, but it would only store author content - not .git folder. Lightning-fs directory can still be out-of-date with inodes, but the failures are likely softer than a corrupted .git folder. Editing operations would be partially complete, instead of structurally corrupted.
- would need some way to journal changes made since last sync or diff to generate list of service edit API calls. This could be done by isopmorphic-git if we were able to detect failures.

### Client dispatches editing API calls to both self and service

- in this design, the client-side data structure exists to cover the service round trip lag.
- what happens if an API call succeeds on client but not on service? So the client data is one or more transactions ahead of the service data.
- essentially, this design relies on the client and service receiving and successfully processing the same API calls in the same order. Software bugs, multiple clients editing simultaneously, or distributed systems issues (partitions, out-of-order).
- since this model uses the API throughout, ...

### Client is terminal for Service

- in this design, the client-side data structures exist only to support the editing UI internals and are not a source of truth.
- the client sends API calls to the service, which sends ground truth updates back to the client. These ground truth updates could include changes from other clients, if we allow multiple clients to edit one branch.
- how does client handle large structural updates from service (where, say, scroll position and selection no longer exist or are in drastically different locations)?

## Options and Reasons

**Status: a record of why, not the design.** The current design is in [collaboration.md](collaboration.md). This section records the options we compared, what we know about each, and what would make us reconsider. "Draft" has the meaning given [there](collaboration.md#terms).

### What earlier spikes established

- **Dolt worked.** The [Dolt spikes](../spikes/dolt-story-tree/README.md) passed their tests for branching, history, and bounded merges. The stated concern was that normalized rows hide the hierarchy and make raw diffs hard for an agent to read.
- **Our own tools work for agents.** In the [browser Git spike](../spikes/browser-git-authoring/findings.md), an agent passed all 40 regression cards using our tools, with no Git or shell. The comparison with plain files and Git was [planned](../spikes/git-authoring/README.md) but never run, and we have [dropped it](#what-agents-use-to-edit).
- **Three areas were left unproven:** merging, the browser, and who may write. The spike assumed that the author and agent take turns. The current design replaces that assumption with shared editing.

Most of that work does not depend on storage. In the core, only `history.ts` and `journal.ts` call Git.

### Where the live project is stored

| Option | For | Against |
| --- | --- | --- |
| Git in the browser | No server state; works offline | Days of writing could exist in only one browser, which can delete it. Several people cannot edit together. |
| Git on the server | Closest to the earlier spikes; one store | Needs a persistent disk, and ties each project to one server |
| Dolt or Doltgres | Built-in versions, branches, and history queries | We do our own diffs and merges, so its main strengths would go mostly unused. Fewer hosting choices than Postgres. |
| Postgres, with versions exported to Git | Hosted; keeps Git's history as an outside copy | Two stores to keep in step, for a benefit that nobody has asked for yet |
| **Postgres only (chosen)** | Hosted everywhere; fewest parts | We write our own versioning, and need a separate backup |

**LightningFS** was the original concern. It can lose or tear recent changes, as [browser-storage.md](browser-storage.md) describes, but the proposed fix looks modest. It is not the main reason for moving. The main reasons are writing that exists in only one browser, and several people editing at once.

**Reconsider Git** if collaborators want to work in GitHub. Versions can be exported as commits.

**Reconsider Dolt** if our versioning code grows well beyond a few tables, or we want rich history queries across drafts. [Doltgres](https://www.dolthub.com/blog/2026-08-06-doltgres-1-0/), a Postgres-compatible Dolt, reached 1.0 in August 2026, after our Dolt spikes chose the MySQL version. Using ordinary SQL keeps that move practical.

### How text is edited together

| Option | For | Against |
| --- | --- | --- |
| Save the whole text, with a revision number | Simplest; no CRDT | Two people cannot type in the same text at once |
| **A CRDT, using Yjs (chosen)** | Same-text editing, reconnecting, and small updates are built in | More to learn and operate; its data is not readable text |

The CRDT is for collaboration, not to save bandwidth. Live editing looked good when we tried it in the [`live-draft` spike](../spikes/live-draft/README.md#stage-5-try-it-by-hand), so authors can type in the same passage, and the CRDT stays.

**One Yjs document per draft**, rather than one per text, gives one stream of updates, and changes to several texts arrive together. The cost is that a browser loads the whole draft.

**Text IDs**, rather than node `$id` plus field name, because keys in a Yjs map cannot be renamed.

**Server libraries.** [Hocuspocus](https://tiptap.dev/docs/hocuspocus/server/hooks) handles connections and syncing, and we would connect our own storage. We looked at `y-postgresql` 1.0.1 and decided against it: it logs database errors rather than reporting them, cannot join our transactions, does not record authors, and can lose edits if two servers write the same document.

### How the tree is stored and changed

| Option | For | Against |
| --- | --- | --- |
| **One JSON document, changed only by the service (chosen)** | Already the core's format; every change is checked first | Structural edits need a connection |
| One database row per node | Parallel edits; SQL queries over nodes | Needs translating both ways; versions span many rows |
| A CRDT, flat in Yjs or with [Loro](https://www.loro.dev/docs/tutorial/tree) | Works offline; no waiting | Everyone gets the same tree, but not always a valid one |

A CRDT accepts every edit, so it cannot keep slugs unique, enforce types, or tell someone that their move lost. We tried concurrent edits in small scripts:

| Two people at once | Yjs, scenes nested in acts | Yjs, flat with a parent field | Loro's tree |
| --- | --- | --- | --- |
| Move a scene / edit its title | Title edit lost | Both kept | Not tested |
| Move the same scene to two acts | Scene duplicated | One move wins | Not tested |
| Move two groups into each other | Not tested | Both drop out of the tree | One move wins |

**Reconsider** rows if trees reach several megabytes or we need to search across projects, and a CRDT tree if authors need to reorganize offline.

We send the tree as plain JSON rather than as a second, read-only Yjs document. The tree has one writer, so there is nothing for a CRDT to merge.

### How annotations are stored

| Option | For | Against |
| --- | --- | --- |
| In the tree, with character offsets | As the core does now | Typing before an annotation changes the tree, which only the service may write |
| **One record each, with Yjs relative positions (chosen)** | Nothing to save as people type; notes do not change the tree | Positions work only within one draft, so versions must store offsets |

The [`live-draft` spike](../spikes/live-draft/README.md#stage-4-annotations) compared 30,000 random edits with the rules in [annotations.ts](../core/annotations.ts). The ranges were the same until an edit deleted the first or last character, and could differ after that.

### How drafts are merged

Git merges lines of text, which suits prose but not `project.json`. We tried seven pairs of concurrent edits to it with `git merge-file`:

| Concurrent edits | Result |
| --- | --- |
| Retitle two different scenes | Correct |
| Retitle one scene, move a distant one | Correct |
| Edit two adjacent beats | Correct |
| Move a scene, edit a beat inside it | Conflict |
| Move a scene, retitle it | Conflict |
| Each side adds an annotation | Conflict |
| Move the same scene to two acts | No conflict, but the scene is duplicated |

Dolt merges a move with an edit cleanly, but treats each text as one value, so two edits to the same text conflict. We need both behaviors, so every storage option needs our own merge, by node and text ID.

### How agents work alongside authors

| Alternative | Why not |
| --- | --- |
| Take turns; nobody edits while the agent works | Authors would wait for long tasks |
| A separate draft for each author | Authors would have to merge often |
| Review agent changes before accepting them | Too slow for small requests, which authors will often trust or spot-check |
| Tell the agent about authors' edits while it works | Needs change notices, rules for re-reading, and restarts when too much changes. The agent must reason about text that changes under it. |

The last is deferred, not ruled out. Merging at the end costs more as runs get longer and overlap more with authors' edits. If conflicts become common, first split large tasks into smaller ones that land separately.

### What agents use to edit

| Option | For | Against |
| --- | --- | --- |
| **Our own tools (chosen)** | Passed all 40 regression cards in both recorded runs. Edits keep IDs and annotations. | Agents have no training on them, and their descriptions add to every model call |
| Plain files and Git | Coding agents are trained on them; might cost less or suit long tasks better | We must export each workspace, give the agent a safe place to run, and turn its file changes back into structural edits without losing IDs or annotations |

We planned a spike, `agent-interface`, to compare the two, and dropped it. The result was unlikely to change what we build, because our tools already work and moving to Postgres barely changes them. They also do not tie us to our own agent loop, since other agents can use them through MCP.

**Reconsider** if agents struggle with large jobs, such as rewriting an act, or if we want to use an agent that works only with files.

### Measurements

These come from short scripts that were not kept, run on one Mac with Node 26. Treat them as rough sizes, not benchmarks. None used a hosted database or many users.

**One author typing for an hour** in a 20 KB scene that grew to 31 KB, saved every 2 seconds, using Yjs and PGlite:

| | Size |
| --- | --- |
| Sending the whole text each time | 46 MB |
| Sending Yjs edits (about 170 bytes each) | 0.3 MB |
| The edits stored in Postgres | 0.5 MB |
| 12 full copies stored in Postgres | 0.2 MB |
| Yjs state at the end | 93 KB |

**The *Earnest* fixture** has 182 nodes and 223 texts. As one Yjs document, it takes 141 KB for 129 KB of text, and loads in 0.2 ms. As one document per text, it takes 132 KB and 3.4 ms. Parsing and serializing its 52 KB `project.json` takes 0.1 ms, and one 20 times larger takes 2 ms.

**Git as an autosave store.** Median times for 500 commits with `isomorphic-git` on a local disk, each changing one file:

| Method | 31 text files | 1,031 text files |
| --- | --- | --- |
| `commitWorkingCopy` in [history.ts](../core/history.ts), which checks every file | 9 ms | 146 ms |
| Writing only the changed Git objects | 3 ms | 5 ms |

Speed is not the obstacle. Each commit added about 32 KB before Git compacted the repository, a save every 3 seconds would make 1,200 commits an hour, and GitHub recommends at most [6 pushes per minute per repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits).

If we export to Git later, commits can be built without a persistent disk, either with [isomorphic-git in memory](https://developers.cloudflare.com/artifacts/examples/isomorphic-git/) or through [GitHub's API](https://docs.github.com/en/rest/guides/using-the-rest-api-to-interact-with-your-git-database).
