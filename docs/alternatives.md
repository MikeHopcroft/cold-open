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