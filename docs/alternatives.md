# Alternatives

This document explores some options for service architecture and storage and is intended as a conversation starter. Ideas in this document do not represent decisions.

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

## Proposed Direction

**Status: proposed, not yet built or tested.** This section describes one design that fits the characteristics above. [Open questions](#open-questions) lists what is still undecided.

In short:

- The service holds the live project in Postgres. Every edit is saved there within seconds.
- Authors edit a shared live draft together.
- Each agent task runs in a private draft. When it finishes, its changes are merged into the shared draft automatically, as one unit that can be undone.
- Git holds versions of the project and is not the live store.

### What we are protecting

In priority order:

1. **The biggest and newest text.** Authors write alone for long stretches, sometimes over days, and may feel they could never write the same thing again. These sessions have no turns, so a design that saves only at the end of a turn protects them least.
2. **History.** Authors want to look back at what was said and what each turn changed.

The measure to minimize is how much writing exists only in one browser. The newest version is not always the best one, for example after an accidental select-all and delete, so nothing is overwritten without keeping the old text.

### Four separate concepts

The notes above use "commit" for several things. This design separates them:

| Concept | Purpose | When it happens |
| --- | --- | --- |
| Autosave | Never lose writing | Every second or two while someone is editing |
| Version | Go back in time, see what a turn changed | At turns, at pauses, and before risky changes |
| Draft | Work together, or try something separately | A person creates one deliberately |
| Merge | Combine work from two drafts | When an agent finishes, or when a person asks |

### Data model

- **Text** has a permanent logical ID: its node's `$id` plus the field name. Moving or renaming a node does not change it.
- **A draft** has a name, a link, and a numbered sequence of edits. Each edit records who made it, when, and in which turn.
- **A version** is a point in a draft's sequence. It records the project tree and the exact content of every text, and has one or more parent versions. Versions form the DAG; individual texts do not, because we would then have to work out which text revisions belong together.
- **A turn** records its message and the versions before and after it, so we can always show what that turn changed.
- **A message** points to the message before it. Drafts that branch from the same place therefore share their earlier conversation without copying it.
- **Version IDs are our own.** Turns, links, and conversations refer to these. A separate table maps each version to its Git commit ID, and each commit message includes the version ID, so we can look up either from the other. If Git history is rewritten, only the table changes.

Postgres stores each draft as:

- **One tree document.** This is the JSON that `project.json` holds today, without its text: every interior node, with its order, its slug, and values such as whether an annotation is resolved.
- **One record for each text field,** however short the text is, including titles. Today `project.json` also holds single-line text of up to 200 characters. If the database did the same, typing in a short beat would rewrite and lock the whole tree, and text would change location as it grew. The Git export can still put short text in `project.json`, so the exported files look the same as now.
- **The edit log.**

Rewriting the whole tree document for each structural edit is cheap. Parsing and serializing the *Earnest* fixture's `project.json` (182 nodes, 52 KB) took 0.1 ms, and one 20 times larger took 2 ms, not counting validation or the database write.

### Saving and versions

- The browser sends edits, not commits. It keeps unsent edits in a small local queue and shows "Saved" only after Postgres has stored them.
- The service creates a version when an author sends a message to the agent, when an agent's changes land, and when editing pauses. An author's last edits therefore never depend on anyone ending a turn.
- The service also creates a version before a risky change: deleting a node, restoring an old version, or shrinking a passage well below its recent peak size (for example, by 30%). Comparing with the peak also catches slow deletion. The edit log keeps everything, so a missed case is harder to find but not lost.
- Fine-grained edits can be thinned out over time, but only once a version pushed to GitHub covers them. Text is small, so at first we keep everything.

### Git

- One worker writes a version from the database, commits it with a Git library, pushes it, and records the commit ID. With only one worker pushing, pushes do not race.
- The export is one-way. The app does not read live state from Git.
- No persistent, mounted disk is needed. The worker's copy of the repository can live in memory or in a temporary folder, because it can always be rebuilt from Postgres.
- Edits since the last push exist only in Postgres, so production Postgres needs its own backups.

Git is not used for autosave because:

- GitHub recommends at most [6 pushes per minute per repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits).
- Saving every 3 seconds would make 1,200 commits an hour, too many to browse.
- A live Git folder needs a persistent disk.

Commit speed is not the obstacle. Median times for 500 commits in Node on a local disk, each changing one file:

| Method | 31 text files | 1,031 text files |
| --- | --- | --- |
| `commitWorkingCopy` in [history.ts](../core/history.ts), which checks every file | 9 ms | 146 ms |
| Prototype that writes only the changed Git objects | 3 ms | 5 ms |

Each commit added about 32 KB before Git compacted the repository.

There are two established ways to build commits without a persistent disk:

| | Git library in memory | GitHub's API |
| --- | --- | --- |
| Example | Cloudflare documents [isomorphic-git with an in-memory filesystem](https://developers.cloudflare.com/artifacts/examples/isomorphic-git/) | GitHub documents [creating commits through its REST API](https://docs.github.com/en/rest/guides/using-the-rest-api-to-interact-with-your-git-database) |
| Strengths | Works with any Git host; one push can carry many commits | No clone; one call can include every changed file |
| Weaknesses | Memory use grows with the project | GitHub only; about three writes per version, subject to [rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) |

We start with `isomorphic-git`, which the code already uses, behind a small interface so that we can switch to GitHub's API. Neither way suits very large repositories, but projects are mostly text.

### Shared drafts

- A project has a small number of named, shared, live drafts. Opening the project opens its main draft, along with anyone else who is there.
- Authors never look for a "session". A session is only a connection, so losing a tab loses nothing except edits not yet sent, which stay in the local queue.
- Prose uses a CRDT, so several people can type in the same passage. A CRDT guarantees that everyone sees the same text, not that the text reads well.
- Changes to the tree do not use a CRDT. The service applies them one at a time; see [Structural edits](#structural-edits).

Changes to the tree should not disrupt people who are editing. Open tabs track the node's `$id`, not its address:

| Change | Behavior for others |
| --- | --- |
| Move or rename | Their tab, cursor, and scroll position stay put |
| Delete | An open tab stays open and offers to restore the node |
| Split or join passages | Blocked while someone else is typing there |
| Large reorganization | Best done in a separate draft, then merged |

### Structural edits

Structural edits are changes to the tree, such as adding, moving, renaming, or deleting a node. The service applies them one at a time, but rejects one only when it conflicts with a change to the same part of the tree. Rejecting every edit that arrives after another structural change, as the core does now, would let one author's rename block another author's unrelated move.

Each request says what the author wants and what they saw, using node `$id`s rather than addresses, which a rename can change. For example: move this scene after that scene; it was in Act 1. In one transaction, the service locks the draft, checks what the author saw, applies the change, validates the tree, and saves the tree document and the log entry.

| Meanwhile, someone else | Result |
| --- | --- |
| Changed something unrelated | Apply both |
| Edited text inside a node being moved or renamed | Apply both |
| Renamed or moved the same node | Reject, and show the current name or place |
| Moved or deleted the neighbor it was to be placed after | Reject, and show the current order |
| Deleted the destination | Reject, and offer to restore it |
| Edited text inside a node being deleted | Ask before deleting |

- The client waits for the service to confirm a structural edit before showing it, so the tree never changes and then changes back.
- Structural edits are disabled while disconnected. Text edits can wait in the local queue, but a move planned against an old tree may no longer make sense.
- Each request has an ID, so a retry after a dropped connection is not applied twice.
- Agents work in private drafts, so their structural changes are checked once, when they land.

**Type guides** are advisory: content that does not match its guide is still valid. A change to a guide therefore cannot invalidate content, and guides can be edited like other nodes. If we enforced guides, one change could affect the whole project and would need a project-wide check.

### Conversations

- Each named draft has its own conversation. It shares the history from before the draft branched off.
- When one draft is merged into another, the destination's conversation continues. The other conversation is squashed into one new message, which summarizes what was decided and why, and links to the full conversation.
- The squashed conversation is kept and stays readable. The agent sees the summary and can look up the rest.

### Agent runs

The main scenario is authors on a call making small edits while one agent works on a larger task.

1. An author sends a request. The service saves a version and creates a private draft from it. Private drafts are temporary and do not appear in the list of drafts.
2. The agent works in its private draft. Authors keep editing, and can see that "Agent is working on Act 2". Nothing is locked.
3. When the agent finishes, the service merges the authors' changes since step 1 into the **private** draft, so any problems stay out of the shared one.
4. If needed, a short **reconcile run** resolves what the merge could not.
5. The result must pass the project's structural checks. It then lands in the shared draft as one unit.

The merge in step 3 compares three texts for each passage: the starting version, the agent's, and the authors':

| Since the agent started, authors changed | Result |
| --- | --- |
| Nothing in this passage | Use the agent's text |
| A different part of the passage | Combine both |
| The same words | Keep the authors' text and start a reconcile run |

A CRDT should not make this decision. It always produces a result, even if that result is two rewrites of one sentence mixed together.

**Reconcile run.** This is a new, small agent task, not a continuation of the first. It receives the original request, the agent's changes, and the authors' changes. It runs when text overlaps, or when authors changed something the agent read or edited. It resolves overlaps and looks for problems of meaning, such as a character who has been renamed. It treats the authors' edits as deliberate and does not undo them.

**Edits during reconciling.** The service merges just the newer edits. After one or two attempts it lands everything that is clean and shows the rest as suggestions. A passage where someone is typing at that moment is also shown as a suggestion.

**Several agents.** They land one at a time, each merged with the result of the one before.

**Stop.** Each run has a status in Postgres. After an author presses Stop, the service refuses further tool calls from that run and never lands its draft, even if the agent itself cannot be cancelled.

**Any agent loop.** The agent only needs tools that read and edit its private draft. Nothing is injected into its conversation while it works, so we do not need to own the loop. [loop.ts](../agent/loop.ts) and [adapter.ts](../agent/adapter.ts) are examples, not requirements.

### Seeing and undoing agent changes

Agent changes are accepted by default. Authors can spot-check them and undo what they do not like.

- After landing, authors see a short summary, such as "Agent updated 14 passages. 1 needs a look. View · Undo".
- The inline diff shows one turn at a time. It compares the agent's result with its own starting point, so other people's edits do not appear in it.
- Undo works on one passage or a whole turn. It reverses only that turn's changes. Restoring the earlier version would also remove everyone else's later work.
- If a passage has been edited since the turn landed, undo shows both texts and lets the author choose.

Landing, undo, and merging named drafts can share the same three-way merge code. It merges the tree node by node, matching nodes by `$id`. Merging the JSON as lines of text could produce invalid JSON or false conflicts. [changes.ts](../core/changes.ts) already compares two trees this way, but the three-way merge is not written yet and is probably the largest new piece of core code in this design.

We cannot hide merging completely, but we can present it as something authors already know: going through marked-up copies and deciding what to keep. Where two versions overlap, the author can keep one, use the other, or ask the agent to blend them. The merge is itself a draft, so it can take as many turns as it needs.

### Deleting text

- **Ordinary deletes** can be undone, because the text stays in history. Saving space is not a reason to remove it.
- **Permanent removal** is for cases such as a pasted password, private details about a real person, or a legal request to erase personal data. It is hard because the text is also in the edit log, old versions, database backups, and GitHub.
- At first, authors can permanently delete only a whole project. Anything narrower is done by hand: blank the text in Postgres, then export the Git history again. This changes Git commit IDs, so the mapping table must be updated. Database backups keep the text until they expire.

### Deployment

- One Node server provides the web app, the API, and WebSockets. State is in Postgres.
- Development runs on the local machine without building containers. PGlite, an embedded Postgres, may remove the need to install a database.
- In production the server can run in a container without a mounted disk. The disk is the expensive part, because it brings backups, failover, and tying each project to one machine.
- One server instance is enough at first. Running several means passing live edits between them.

### Alternatives considered

| Alternative | Why not |
| --- | --- |
| Git repository in the browser | Unsynced work exists in only one browser, which can delete it. LightningFS can also lose or tear recent changes; see [browser-storage.md](browser-storage.md). This is a limit of LightningFS rather than IndexedDB, whose transactions are atomic. |
| Tree nodes as separate database rows | Allows parallel structural edits and SQL queries over nodes, which we do not need yet. The core would need translation in both directions, and versions would span many rows. Worth revisiting if trees reach several megabytes or we need to search across projects. |
| A separate draft for each author | Authors would have to merge often. |
| Review agent changes before accepting them | Too slow for small requests, which authors will often trust or spot-check. |
| Tell the agent about author edits while it works | Needs change notices, rules for re-reading, and a way to restart the agent when too much changes. The agent must also reason about text that changes under it. Merging at the end avoids all of this. |

The last alternative is deferred, not ruled out. Merging at the end costs more as runs get longer and overlap more with authors' edits. If conflicts become common, the first remedy is to split large tasks into smaller ones that land separately.

### Open questions

- **Offline work.** This design assumes authors are usually connected. Working for days without a connection would need much more in the browser.
- **Large tasks land all at once.** This avoids a half-finished Act 2, but authors wait longer to see results. Would a view of the agent's private draft help?
- **One conflict does not block the rest.** The draft may be briefly inconsistent, for example with a character renamed everywhere but one line. Is that acceptable?
- **Where annotations live.** Today they are a flat list in `project.json`, and each stores where it starts and ends as character offsets in its text. Typing before an annotation therefore changes the tree document. There are two separate questions:
  - *How are positions stored?* Offsets must be updated as people type, wherever they are stored. CRDTs usually offer relative positions, which stay with a particular character. These depend on the CRDT's own history, so they stop working if a text is rebuilt from plain text, for example after a Git import. We could then search for the annotation's source text, which is already stored, and mark the annotation as detached if it is not found.
  - *Should each annotation be its own record?* It could be a row that names its target (node `$id` and field), its start and end, its source text, and whether it is resolved. Adding or resolving a note would then not lock the tree. The Git export could still put annotations in `project.json`.

  Either way, a version must include its annotations, or going back in time would show old text with today's notes.
- **Pushing from a shallow clone.** Can `isomorphic-git` commit and push reliably without downloading the full history? If not, GitHub's API is the fallback.
- **Permanent removal.** What do the law and our authors require before we open this to the public?

### First experiment

Build a small spike in which two browsers edit one scene while an agent works on a larger task that includes it. It should answer:

- Does shared live editing feel right, including when the tree changes?
- Does work survive closing a tab, losing the connection, and restarting the server?
- How long do agent runs take, how often do they overlap with authors' edits, and how often does reconciling succeed?
- Does the reconcile run notice changes in meaning? Test cases should rename a character, change a plot fact, and delete a scene while the agent is working.
