# Live draft

**Status: frozen at tag spike/live-draft.** All five stages are built, and the design
holds. See the [findings](#findings).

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

## What we knew before starting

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

## Run

Requires Node.js 22.18 or newer. Run `npm install` in the repository root and
then here, and then:

```sh
npm test
```

To try the page, run `npm run page`. To test it in two browsers, run
`npm run test:page`, which needs the browser from
`npx playwright install chromium`.

The tests start Postgres in its own process, with its data in a temporary folder,
and remove both afterwards.

| File | Purpose |
| --- | --- |
| [server.ts](server.ts) | Hocuspocus, storing each edit before applying it |
| [client.ts](client.ts) | One author's copy of a draft, and its "saved" state |
| [messages.ts](messages.ts) | The messages that confirm edits and share the tree and annotations |
| [store.ts](store.ts) | Drafts, edits, and versions in Postgres |
| [main.ts](main.ts) | The server as its own process, which can kill itself at a given step |
| [database.ts](database.ts) | Starts and stops Postgres |
| [confirm.test.ts](confirm.test.ts) | Stage 1 |
| [versions.test.ts](versions.test.ts) | Stage 2: versions, folding, and restoring |
| [crash.test.ts](crash.test.ts) | Stages 2 and 3: killing the server. `ROUNDS=200` makes the random test longer. |
| [tree.ts](tree.ts) | Converts between a draft and the core's project model |
| [structure.ts](structure.ts) | Structural edits, and what conflicts |
| [structure.test.ts](structure.test.ts) | Stage 3 |
| [anchors.ts](anchors.ts) | Where an annotation is attached |
| [annotations.ts](annotations.ts) | Annotations, and what can be done to them |
| [annotations.test.ts](annotations.test.ts) | Stage 4 |
| [page/](page) | Stage 5: the page, its server, and its tests |
| [measure.ts](measure.ts) | How the number of edits affects loading and folding |
| [memory.ts](memory.ts) | Server memory for each open draft, and the size of its edits |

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
- **Server:** Hocuspocus, chosen in [stage 1](#stage-1-confirm-only-what-is-stored).
- **Storage:** our own module, using ordinary SQL.
- **Database:** real Postgres in its own process, from the npm package
  `embedded-postgres`, so nothing has to be installed on the system. The plan was
  to use PGlite, but its wrapper for several connections has a bug; see
  [stage 2](#stage-2-survive-crashes).

## Stages

Each stage can stop the spike. Record what was learned before starting the next.

### 1. Confirm only what is stored

Two scripted clients type into one text.

- [x] An edit is confirmed only after its Postgres transaction commits.
- [x] If a save fails, the edit stays unconfirmed. When the store recovers, it is
      saved without the client restarting.
- [x] If the connection drops after the commit but before the confirmation, the
      edit is sent again and appears once.
- [x] Each stored edit has the right author and time.

**Decided:** Hocuspocus, with our own confirmation.

### 2. Survive crashes

The server runs as a separate process that the test can kill. Each scripted
author types words that are unique, and the test keeps its own record of which
were confirmed.

- [x] Kill the server at every step of saving, folding, and creating a version.
      After a restart, every confirmed word is there, and no word appears twice.
- [x] Kill it at random moments during continuous typing, many times over, with
      the same result.
- [x] A version holds the text, tree, and annotations from one moment, even while
      people type.
- [x] Restoring a version works while clients are connected.
- [x] All of these pass on real Postgres.

**Decided:** the storage design holds. Fold a draft once it has 10,000 edits that a
version covers.

### 3. Change the tree while people type

Structural requests go to the service, which sends the new tree to everyone.

- [x] Every row of the [conflict table](../../docs/collaboration.md#structural-edits)
      behaves as described.
- [x] A client that misses tree messages catches up when it reconnects.
- [x] Repeating a request with the same ID changes nothing.
- [x] A client typing in a deleted scene keeps its text, and restoring the scene
      brings back everything typed since.
- [x] Several clients make random text and structural edits. When they stop, all
      have the same text and tree, the tree passes the core's validation, and
      every text in the tree exists.

**Decided:** keep the tree and text separate. It took fewer rules than we expected.

### 4. Annotations

- [x] Ranges follow typing by other people, without any annotation being saved.
- [x] Ranges match the core's rules in
      [annotations.ts](../../core/annotations.ts) for the same random edits, until
      an edit deletes the first or last character. After that they can differ.
- [x] Ranges are exact after a version is restored.
- [x] Undoing a deletion brings the annotation back, for everyone.

**Decided:** keep annotations as separate records with Yjs positions.

### 5. Try it by hand

A small page with an outline, titles and beats that become editors when clicked,
and one scene editor. Run `npm run page`, and open the two addresses that it prints
in two windows, side by side.

Checked by tests in Chromium:

- [x] Your cursor, selection, and scroll position stay put while someone else
      moves, renames, or edits nearby.
- [x] Clicking into a text does not make it jump.
- [x] The saved indicator is accurate.
- [x] Someone in a deleted scene is told, keeps writing, and can restore it.
- [x] Closing a tab with unsaved edits warns the author.

To judge by hand, also in Safari, which the tests do not cover:

- [ ] Is the saved indicator calm enough? "Show every save" gives the other kind.
- [ ] Is it clear what happened when someone deletes your scene?
- [ ] What is it like when the database is slow or down? The page can pretend.

Nobody answered these three before the freeze, and nobody has reported trying Safari.
They are left for the real client.

**Decided:** collaborative editing looks good by hand, so keep the CRDT, and let
several people type in the same passage.

## Measure

- Time from typing to "Saved", and to appearing in another browser: see
  [stage 2](#stage-2-survive-crashes).
- Time to load a draft with many edits that have not been folded: also stage 2.
- Size of the Yjs document and of the edit log after an hour of simulated typing:
  see [size and memory](#size-and-memory).
- Server memory for each open draft: also there.

Local results say little about a hosted database. Add an artificial delay to
database calls to see how the design behaves with a slower one.

## If it fails

| Problem | Next option |
| --- | --- |
| Hocuspocus cannot confirm or recover reliably | Our own small server, using `y-protocols` |
| The CRDT costs more than it gives | Save whole texts with a revision number, with one person at a time in each passage |
| Tree and text are hard to keep in step | Put the tree in a Yjs document that only the service writes |

## Findings

### Stage 1: confirm only what is stored

**"Saved" can be trusted in every case we tried, but not with Hocuspocus's own
signal.** Nine tests pass, first on PGlite and now on real Postgres. They
include killing the database process, and three clients making 600 random edits
through 27 to 42 dropped connections and failed saves. No edit was lost or
repeated, and no client said "saved" while an edit it could see was not stored.
We also broke the code in seven ways, and the tests caught each one.

**What Hocuspocus gets wrong for us:**

| Problem | What we do |
| --- | --- |
| It confirms edits held only in memory. | Store each edit in `beforeSync`, which runs before the edit is applied or confirmed. |
| Its count of unsynced changes can reach zero too early. After three edits made offline, it did so when only the first was stored. | Ignore it, and use our own confirmation. |
| After a failed save, it closes the document's connection but not the socket, and never tries again. | The client calls `authenticate()` again, waiting longer each time. |
| If a draft cannot be loaded, the client is told that permission was denied, after being told that it was accepted. | Treat this as a failure to try again. A real sign-in will need to tell the two apart. |
| If `delay` is set below `minDelay` (1 second by default), the client never connects, and reports nothing. | Set both. |

**How our confirmation works.** The client numbers its own edits. After sending
some, it sends a checkpoint that asks whether everything up to edit N is stored.
Hocuspocus handles one connection's messages in order, so when the server reaches
the checkpoint, it has already stored the edits sent before it. After a
reconnection, earlier edits may have been lost on the way, so the server first
waits until it has stored the client's reply to its sync message, which holds
everything the server lacks.

**Decision: keep Hocuspocus.** The workarounds are small, and it gives us
connections, reconnecting, presence, and several documents on one socket.
Reconsider if stage 3 needs more workarounds of this kind.

**Worth knowing for later stages:**

- Other authors see an edit only after it is stored, so a slow database delays
  live editing as well as "Saved". With no batching and a local PGlite, other
  clients saw an edit after about 1 ms and "Saved" took about 2 ms (medians). A
  hosted database will be slower.
- Each batch of edits is one row and one message, so the batching delay sets both
  the number of rows and how live the editing feels. [Stage 2](#stage-2-survive-crashes)
  suggests a value.
- An edit can be stored more than once, if its confirmation was lost. This is
  harmless, because applying a Yjs edit twice changes nothing.
- A row's author is whoever sent it.
- An edit that was never confirmed exists only in the browser's memory, so closing
  the tab loses it. Stage 5 covers the warning.

### Stage 2: survive crashes

**No confirmed edit was lost, whenever we killed the server.** The tests kill it at
20 points in saving, making a version, folding, and restoring, and at random
moments while three people type. After each kill they look in the database itself,
because clients would send a restarted server whatever it had lost. A long run of
200 random kills covered 12,318 words and 883 versions, and nothing was lost or
repeated. We broke the code in ten ways. The tests caught nine, and the tenth
showed that a precaution was not needed, so we removed it.

These tests stop the server and the database suddenly. They do not show what
happens when the machine loses power.

**We use real Postgres, not PGlite.** PGlite itself works correctly: used directly,
with four callers and transactions, it gave no wrong answers. But it has only one
connection, and the crash tests need several, from two processes. Sharing it
through its wrapper, `pglite-server`, is what fails. With a transaction open on one
connection, others got the wrong answers about half the time (`pglite-socket`
0.3.4 and 0.3.5). This is a known bug,
[electric-sql/pglite#1046](https://github.com/electric-sql/pglite/issues/1046),
still open in December 2026: the wrapper can mix up messages from different
connections. Real Postgres gave no wrong answers in 141,753 queries.

The npm package takes about 340 MB, and its programs come from a third party. To
use another copy of Postgres, set `POSTGRES_BIN` to the folder that holds `initdb`
and `postgres`.

**Rules that the storage code depends on:**

| Rule | Otherwise |
| --- | --- |
| Folding deletes exactly the rows it read, not a range of IDs. | Rows can commit out of order, so it could delete an edit that it never saw. |
| Folding carries along an edit whose predecessor is missing. | A crash can lose one edit on its way to the server, and the next is then stored first. Our first version refused to fold these, which the random test found. |
| Restoring saves the current state in the same transaction. | Words stored between the two steps would be in neither the draft nor its history. |
| After a failed restore, the server reads the draft again until it succeeds. | The restore may have been stored after all, and no client would send it again. |
| Loading a draft is one SQL statement. | A fold between two statements could hide edits. |
| Making a version locks the draft with `for no key update`. | A plain `for update` would stop people from saving until the version is done. |

**How often to fold.** Folding makes loading faster, but it discards who typed what
and when. Loading stays quick for a long time, so there is no hurry:

| Edits not folded | Load | Make a version | Fold | Load afterwards |
| --- | --- | --- | --- | --- |
| 1,800 | 14 ms | 16 ms | 10 ms | 4 ms |
| 10,000 | 57 ms | 73 ms | 39 ms | 13 ms |
| 50,000 | 356 ms | 470 ms | 281 ms | 127 ms |

Folding at 10,000 edits keeps loading and versions under 100 ms here. At 120 saves
a minute, that is more than an hour of steady typing by one author. Run
`npm run measure` to repeat this.

**How long to batch edits.** We suggest 300 ms. Everyone else waits for the batch
and then for the database, so batching for a second would make live editing feel
slow. One author typed for 8 seconds with a delay added to each save:

| Batch | Added delay | Others see it (median / 95%) | Saves a minute |
| --- | --- | --- | --- |
| 100 ms | 20 ms | 127 / 130 ms | 285 |
| 300 ms | 20 ms | 208 / 329 ms | 113 |
| 300 ms | 100 ms | 305 / 408 ms | 98 |
| 1,000 ms | 20 ms | 692 / 1,028 ms | 45 |

**Worth knowing for later stages:**

- "Saved" is true only when *every* edit is stored, so during steady typing it
  appears only in pauses. The page in stage 5 needs something calmer than a label
  that keeps changing, such as a warning only when edits have waited too long.
- The server stores one connection's edits one at a time. If the database takes
  longer than the batch, edits queue up. They are safe, but not yet saved.
- Nothing decides *when* to make a version or to fold yet. The tests ask for each
  one.
- Making versions and folding use the same thread as live editing. When a test did
  both constantly, saving fell behind three clients making about 750 edits a
  second. If this matters in practice, move that work to another thread.

### Stage 3: change the tree while people type

**The tree and text work well as two parts, on a real project.** *Earnest* splits
into a 31 KB tree and 223 texts, and the core accepts it. One author typed in a scene
while another moved and renamed it ten times each: no text was lost, and the cursor
stayed in place. In a random test, three clients made about 650 tree changes and
typed 2,460 words through 86 dropped connections and lost replies. All ended with
the same draft, which passed the core's validation.

Killing the server at seven points in a tree change never left it half done, and
the client's request was then done exactly once. We broke the code in 14 ways, and
the tests now catch all of them.

**What turned out simpler than planned:**

- **Browsers may create texts.** Named texts at the top of a Yjs document always
  merge, so two people cannot replace each other's. Only entries in a Yjs map have
  that problem, and we do not need one.
- **A request needs one number, not a description of what the author saw.** The
  service logs which node each structural edit changed. From the revision that the
  author had, it can work out what has changed since, and who did it.
- **Fewer conflicts.** Moving and renaming the same scene do not conflict, so both
  are done. Two scenes with the same slug are not a conflict for authors, who never
  see slugs, so the service changes one.

**What needed more care:**

- Deleting an act that just gained a scene now asks first. The author has not seen
  what they would delete.
- Restoring something may need another choice: its act may be gone, or it may have
  been deleted together with its act.
- If the database fails, the service repeats a tree change until it knows the
  result. This is safe, because each request has an ID.

**What the core lacks:** edits by `$id` rather than by address, which the spike
translates; and putting back a removed node with its old `$id`s, which the spike
does itself and then validates.

**Speed.** On this machine, with a local database, a move took 3 ms, and others had
the new tree in the same time. Deleting took 5 ms, because it also makes a version.
Each change sends everyone the whole tree, 31 KB or 13 KB compressed.

**A false alarm.** Some crash tests failed now and then. When we kept the output, the
failures matched the times when the Mac had gone to sleep, which used up the tests'
time limit. The earlier failures also came from a run during which it slept. With
sleep prevented, about 1,300 kills passed. On a Mac, run long tests with
`caffeinate -i npm test`.

**Not covered:** the server trusts the contents of the messages it receives. A real
one must check them, and must also check who may change what.

### Stage 4: annotations

**Notes stay on their words while people type, and nothing is saved to keep them
there.** They also survive folding, a restart, and moving, deleting, or restoring
their scene. Restoring a version puts them back exactly. In a random test, three
clients made about 1,400 edits, undos, and notes through about 30 dropped
connections, and all ended with the same notes in the same places. A version built
from the database alone agreed with them. We broke the code in 11 ways, and the
tests caught each one.

**Undo needs care.** When someone undoes a deletion, Yjs makes new characters, and
only that person's browser knows that they replace the old ones. By default, that
browser would show the note in place while everyone else saw it detached. So:

- browsers turn that default off, and all see the same; and
- after an undo, the browser that did it asks the server to attach the notes again.

This is better than the core's rule, by which a detached note never comes back.

**Ranges differ from the core's in two everyday cases.** Until an edit deletes the
first or last character of the words, the two always agree. Yjs ranges also always
cover every original character that is left. For a note on "set the letter":

| Edit | Yjs | Core |
| --- | --- | --- |
| Replace "letter" with "note", at once | set the | set the note |
| Replace "letter" by typing "note" | set the | set the n |
| Replace "She set" with "Mara put" | Mara put the letter | the letter |

We accept these. Neither method is always better, and following the core's rules
would mean saving notes as people type. The first case matters for agents, which
replace whole words at once. An agent workspace maps notes with the core's rules,
so when its work lands, the service can attach them where the core put them.

**Worth knowing for later:**

- After a reconnection, the server must have the client's missed edits before it
  handles a note, because the note may be on words that have not arrived.
- Every change to a note sends all of the draft's notes to everyone, and an undo
  sends one request for all the notes that it affects. An earlier version sent one
  for each note and reloaded the draft each time, and fell seconds behind.
- Notes on a deleted scene are not in versions, but are kept for when the scene is
  restored.
- Cutting and pasting still detaches notes. Attaching them again could work as it
  does after an undo.

### Stage 5: try it by hand

**Collaborative editing looks good by hand.** The problems found on the way were in
the page, not in the design.

Fourteen tests drive two browsers with real typing and clicks, and measure where things
are on the screen. They pass, and passed in five repeated runs. They found problems
that the real client should avoid:

| Problem | What to do |
| --- | --- |
| When someone added lines above, the text that others were reading or writing jumped down. | Make CodeMirror measure at once after each edit from someone else. By itself it corrects the scroll position later, and can forget to, because the other author's cursor moves with their text. See [editor.tsx](page/editor.tsx). |
| When a scene moved to another act, the outline changed height and the whole page moved. | Let each pane scroll by itself, never the page. |
| Clicking a beat could change where its lines wrapped. | Plain text needs the same font, spacing, and `white-space: break-spaces` as the editor. |
| A new beat did not open for typing. | The new tree arrives before the reply to the request that added it, so expect either order. |
| The browser's own Undo command would not have brought notes back. | Attach notes again whenever Yjs undoes something, not only for our own key. |

**From trying it by hand:** the page first allowed notes only on a scene's main text,
and did not say so. An author tried a beat first. Notes now work on titles, beats, and
scenes. Cursors also reached the other window only with the next edit, or up to 6
seconds later, because they waited in the same batch. They now arrive within a
fraction of a second.

Cursors in beats still vanished on switching windows. The editor closed, because that
takes the focus away, and plain text showed no cursors. An editor now stays open until
the author goes elsewhere on the page, and plain text shows cursors too. The tests had
missed this because Playwright makes every page believe that it has the focus.

**The saved indicator** says "Saved" unless an edit has waited for more than 3
seconds. So it does not change while someone types, and it is right about everything
typed before then. If saving fails, it says for how long, or that the latest writing
is only on this computer.

Between clicking "Add beat" and the server's reply, anything typed is lost. That is
a few milliseconds here, but would be noticeable with a slow connection.

**Not fixed:** a new beat in a short scene pushes down the text below, even if someone is
writing in it. [`agent-landing`](../agent-landing/README.md) found this in its copy of
the page, and gives the beats a fixed height instead.

**Undo** reverses only your own typing, so other people's edits never block it. The
result can read oddly. If Ana types "The bell rings twice" and Ben adds "gong" before
"twice", undoing Ana's "twice" leaves "The bell rings gong". Ctrl+Z does not bring back a deleted
scene, because the tree is not in the CRDT. The author uses Restore instead.

### Size and memory

**One server can hold many open drafts.** Each row is a copy of *Earnest* with one
author connected:

| Draft | Edit log in Postgres | Yjs data | Server memory |
| --- | --- | --- | --- |
| Newly created | none | 137 KB | 0.35 to 0.45 MB |
| After an hour of steady typing by one author (6,800 saves) | 1.2 MB | 185 KB | 0.8 MB |
| After 10,000 saves scattered over the whole play | 1.8 MB | 335 KB | 2.1 MB |

So a thousand drafts like the second would need about 0.8 GB. The server gives the
memory back when everyone leaves a draft. Memory depends more on how scattered the
edits are than on how much was typed. This counts what JavaScript holds, not the
whole process. Run `npm run measure:memory` to repeat it.

**Deleted text leaves a trace.** Yjs drops the characters but remembers that they
existed, so that late edits next to them still find their place. We typed 100,000
characters and then deleted nearly all of them:

| How they were typed | Before | After |
| --- | --- | --- |
| Straight through | 100 KB | 64 bytes |
| Moving the cursor about every 100 characters | 132 KB | 32 KB |
| Moving the cursor about every 20 characters | 262 KB | 162 KB |

A draft that is edited for a long time therefore grows slowly. If that ever matters,
the service could rebuild its Yjs data from plain text while nobody has it open.
Versions would not change, because they hold plain text.
