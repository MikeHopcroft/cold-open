# Live draft

**Status: planned.** Nothing is implemented yet.

## Question

**Can we trust "Saved", and do the tree and the text work well together while
several people edit?**

This tests the riskiest parts of the
[collaboration design](../../docs/collaboration.md): text shared through Yjs, a
JSON tree that only the service changes, and both stored in Postgres. If it
fails, the design changes before we build on it.

It succeeds if:

1. No edit that was shown as saved is ever lost, whenever the server is killed.
2. An edit that could not be saved is never shown as saved, and is saved without
   the author doing anything once the problem ends.
3. Browsers that stop editing end up with the same text and the same valid tree.
4. Moving, renaming, or deleting a scene does not disturb someone typing in it.

## What we know already

A short probe of Hocuspocus 4.11.0, with two scripted clients and a pretend
store that took 400 ms, found:

- Hocuspocus acknowledges an edit once it is applied in memory, so by itself its
  "synced" signal does **not** mean stored.
- It waits for the `beforeSync` hook before applying an edit. When the hook
  stored the edit first, the client's count of unsynced changes fell only
  afterwards. Other clients also saw the edit only afterwards.
- When the hook threw an error, the server closed the connection. The client
  still counted the edit as unsynced, but had not reconnected 9 seconds after
  the store recovered.

So the normal case looks workable, and recovering from a failed save is the
first problem to solve.

## Scope

**In:** one project (*Earnest*), one draft, one server, several clients, text
edits, structural edits, annotations, versions, and a small web page.

**Out:** agents, merging, several drafts, conversations, import and export,
sign-in, hosting, several servers, and long periods offline.

## Approach

```text
scripted clients, later a web page
        │  one WebSocket: Yjs edits, tree messages, structural requests
        ▼
Node server ── tree: load, check, apply, validate
        │   └─ text: one Yjs document
        ▼
Postgres: tree, text edits, text snapshot, annotations, content, versions
```

- **From the core:** loading and validating projects, and applying structural
  edits. An adapter gives each text an ID when it loads *Earnest*, and builds the
  core's model from the tree and the Yjs document. The core itself does not
  change in this spike.
- **Text:** `yjs`, with `y-codemirror.next` in the web page.
- **Server:** Hocuspocus if it passes stage 1. Otherwise a small WebSocket server
  using `y-protocols`.
- **Storage:** our own module, using ordinary SQL.
- **Database:** PGlite, run as its own process with
  [`pglite-server`](https://pglite.dev/docs/pglite-socket), so that our server
  can be killed separately. We connect with an ordinary Postgres client, so
  changing to real Postgres is only a change of address.
  - In a short test, killing the PGlite process itself 12 times during continuous
    inserts lost no confirmed rows.
  - It shares one connection among its clients. A second client waited while the
    first had a transaction open, so it cannot test locking between transactions.
  - It runs with `fsync` off, so it cannot show that data survives a power
    failure.

## Stages

Each stage can stop the spike. Record what was learned before starting the next.

### 1. Confirm only what is stored

Two scripted clients type into one text.

- [ ] An edit is confirmed only after its Postgres transaction commits.
- [ ] If a save fails, the edit stays unconfirmed. When the store recovers, it is
      saved without the client restarting.
- [ ] If the connection drops after the commit but before the confirmation, the
      edit is sent again and appears once.
- [ ] Each stored edit has the right author and time.

**Decide:** Hocuspocus, or our own server.

### 2. Survive crashes

The server runs as a separate process that the test can kill. Each scripted
author types words that are unique, and the test keeps its own record of which
were confirmed.

- [ ] Kill the server at every step of saving, folding, and creating a version.
      After a restart, every confirmed word is there, and no word appears twice.
- [ ] Kill it at random moments during continuous typing, many times over, with
      the same result.
- [ ] A version holds the text, tree, and annotations from one moment, even while
      people type.
- [ ] Restoring a version works while clients are connected.
- [ ] Once these pass on PGlite, run them again on real Postgres.

**Decide:** whether the storage design holds, and how often to fold edits.

### 3. Change the tree while people type

Structural requests go to the service, which sends the new tree to everyone.

- [ ] Every row of the [conflict table](../../docs/collaboration.md#structural-edits)
      behaves as described.
- [ ] A client that misses tree messages catches up when it reconnects.
- [ ] Repeating a request with the same ID changes nothing.
- [ ] A client typing in a deleted scene keeps its text, and restoring the scene
      brings back everything typed since.
- [ ] Several clients make random text and structural edits. When they stop, all
      have the same text and tree, the tree passes the core's validation, and
      every text in the tree exists.

**Decide:** whether keeping the tree and text separate is worth the extra rules.

### 4. Annotations

- [ ] Ranges follow typing by other people, without any annotation being saved.
- [ ] Ranges match the core's rules in
      [annotations.ts](../../core/annotations.ts) for the same random edits.
- [ ] Ranges are exact after a version is restored.
- [ ] Undoing a deletion: does the annotation come back? The core keeps it
      detached, so record what Yjs does and choose.

### 5. Try it by hand

A small page with an outline, titles and beats that become editors when clicked,
and one scene editor. Open it in two browsers.

- [ ] Your cursor, selection, and scroll position stay put while someone else
      moves, renames, or edits nearby.
- [ ] Clicking into a text does not make it jump.
- [ ] The saved indicator is accurate and not distracting.
- [ ] The message for a deleted scene is clear, and Restore works.
- [ ] Closing a tab with unsaved edits warns the author.

**Decide:** whether it feels calm enough, and whether typing in the same passage
is useful or confusing.

## Measure

- Time from typing to "Saved", and to appearing in another browser.
- Size of the Yjs document and of the edit log after an hour of simulated typing.
- Time to load a draft with many edits that have not been folded.
- Server memory for each open draft.

Local results say little about a hosted database. Add an artificial delay to
database calls to see how the design behaves with a slower one.

## If it fails

| Problem | Next option |
| --- | --- |
| Hocuspocus cannot confirm or recover reliably | Our own small server, using `y-protocols` |
| The CRDT costs more than it gives | Save whole texts with a revision number, with one person at a time in each passage |
| Tree and text are hard to keep in step | Put the tree in a Yjs document that only the service writes |

## Findings

None yet.
