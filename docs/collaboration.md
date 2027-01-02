# Collaboration and storage

**Status: working design, not yet built.** This describes how authors and
agents edit a project together, and how their work is saved. The
[`live-draft` spike](../spikes/live-draft/README.md) tested live editing and saving,
and they hold. The [`agent-landing` spike](../spikes/agent-landing/README.md) tested
landing and undoing agent work, and that holds too. We are still trying its page by hand.
[alternatives.md](alternatives.md) records the options we considered and why we
chose these. Where this document and [design.md](design.md) differ, this one is
current.

## Summary

- The service keeps the live project in Postgres. Nothing depends on one
  browser or one server's disk.
- Several authors can edit the same draft at once, including the same passage.
- Text is shared through a CRDT. The tree is plain JSON that only the service
  changes.
- An agent works in its own workspace. Its changes are merged into the draft
  when it finishes, as one unit that can be undone.
- Projects can be exported to a folder or zip file, and imported from one.

## What we protect

In priority order:

1. **The biggest and newest text.** Authors write alone for long stretches,
   sometimes over days, and may feel they could never write the same thing
   again. These sessions have no turns, so saving cannot wait for one to end.
2. **History.** Authors want to look back at what was said and what each turn
   changed.

The measure to minimize is how much writing exists only in one browser. The
newest text is not always the best, for example after an accidental select-all
and delete, so old text is always kept somewhere.

## Terms

| Term | Meaning |
| --- | --- |
| **Project** | One body of work, such as a play or a book. |
| **Manuscript** | The writing itself: the acts, scenes, and text. |
| **Draft** | A complete, separately editable copy of the whole project, with its own tree, text, annotations, versions, and conversation. It has a name and a link. In Git terms, it is a branch plus its uncommitted changes. |
| **Main draft** | The draft that every project starts with. |
| **Version** | A fixed point in a draft's history. |
| **Turn** | One request to an agent and the work that follows. |
| **Agent workspace** | An agent's temporary copy of a draft. It has no name, does not appear in the list of drafts, and has one writer. It is not a draft. |
| **Session** | One browser's connection to a draft. Losing it loses nothing except edits not yet sent. |
| **Tree** | The project's structure: its nodes, their order, slugs, and values that are not text. |
| **Text** | One editable text, such as a scene's title or a beat. |

Opening a project opens its main draft, along with anyone else who is there. A
new draft can be started from any version. A project should need only a few.

## The tree and the text

Each draft has two main parts, plus its [annotations](#annotations):

| Part | Holds | Format | Who can write |
| --- | --- | --- | --- |
| **Tree** | What `project.json` holds today, without its text or annotations | JSON with a revision number | Only the service |
| **Text** | Every editable text, however short | One [Yjs](https://github.com/yjs/yjs) document per draft | Anyone editing the draft |

Together these replace `project.json` and the `files/` folder. An adapter builds
the core's in-memory model from them, so search, validation, and change reports
can work much as they do now.

### Text IDs

Each text has its own permanent ID. The tree says which text belongs to which
field. The [core](../core/project.ts) uses this form too:

```json
{
  "$id": "25c96788-3df6-4aa7-a532-ccc5064303e8",
  "$slug": "i-1-cucumber-sandwiches",
  "title": { "$text": "9f1c2ab4-6a0e-4f0e-9a55-0d5c0f6f7a11" },
  "text": { "$text": "c07e51d8-1b7e-4c39-8f43-5b0a7f1f2e90" }
}
```

In the Yjs document, each text is a separate named text at the top level, and its
name is the text ID. These names cannot be changed, so a name that included the
field would force us to copy text whenever a type guide renamed a field. With text IDs, renaming a field or moving
a node changes only the tree.

- An ID identifies a text, whatever its words are, so it stays the same when they
  change. It is not a hash. Code should compare IDs, but never read meaning into them.
- New texts get random UUIDs. A text imported from files gets the ID
  `<node $id>/<field>`, so importing the same project twice gives the same IDs.
- Each text ID appears exactly once in a draft, in its tree or as the body of an
  annotation.
- Copying a node gives its texts new IDs.
- Drafts that branch from the same version keep the same text IDs, so a merge
  can match them.
- Agents use addresses such as `script/acts/act-i/title` and never see text IDs.

An annotation's saved copy of the words it was attached to is a fixed record,
not an editable text, so it has no text ID in a draft. The core, which still keeps
annotations in the tree, gives it one.

## Editing text

- Each browser holds the draft's whole Yjs document, so every text is live
  whether or not an editor is open on it. A text without focus is shown as plain
  text that redraws when it changes. Clicking it opens a CodeMirror editor on
  the same text.
- When two people type in the same text, both sets of changes are kept. A CRDT
  guarantees that everyone sees the same text, not that it reads well. We tried
  live editing by hand in the spike, and it looks good, so we keep this.
- The service cannot cleanly reject part of a text edit. Rules such as "a title
  is one line" belong in the editor, and the service corrects what slips
  through.
- Ctrl+Z is local to the editor and reverses only the author's own typing. It
  does not bring back a deleted scene; for that, authors use Restore.

There is no command to split or join scenes. Authors create a scene, then cut
and paste, as they would in any editor.

### What the browser must get right

The spike's [page](../spikes/live-draft/README.md#stage-5-try-it-by-hand) showed that
these are easy to get wrong:

- **Nothing jumps.** After each edit from someone else, make CodeMirror measure at
  once, so that it keeps the scroll position. Each pane scrolls by itself, never the
  whole page. Plain text uses the same font, spacing, and wrapping as the editor. Each
  part of the page has a fixed share of the height, so that a new beat does not push down
  the text below.
- **Cursors are live.** Send cursor moves at once rather than with the next batch of
  edits. Show other people's cursors in plain text too, and keep an editor open when
  the author switches windows.
- **"Saved" is calm.** Say "Saved" unless an edit has waited for more than about 3
  seconds. Warn before closing a tab with unsaved edits.
- **Messages arrive in either order.** The new tree can arrive before the reply to the
  request that changed it.
- **Nothing typed is lost while waiting.** After "Add beat", keep what the author types
  until the new beat arrives. The spike does not do this.
- **Annotations work on every text**, including titles and beats.
- **Emoji stay whole.** When autocorrect or an emoji keyboard swaps one emoji for a
  similar one, CodeMirror can report a change to half of it. That destroys the emoji, and
  people then have different text. The editor must widen the change, as the
  [`agent-landing` page](../spikes/agent-landing/page/editor.tsx) does. We have not tried
  real emoji keyboards, phones, or Chinese and Japanese input.

## Annotations

Each annotation is its own record, outside the tree, so adding or resolving a
note does not change the tree. A record holds:

- its `$id`, and the text ID of the text it is attached to;
- where it starts and ends, as two Yjs relative positions;
- the words it was attached to, as they were at the time;
- the text ID of its body, and whether it is resolved.

It has no slug. One is made from its words when an agent or an export needs it.

A relative position stays with a character rather than an offset, so nothing has
to be saved as people type. Text typed at either edge stays outside, text typed
inside joins, and deleting part of the range shortens it. If nothing is left, the
annotation is detached. These are the rules in
[annotations.ts](../core/annotations.ts), except that the results can differ once
the first or last character has been deleted; the
[`live-draft` spike](../spikes/live-draft/README.md#stage-4-annotations) shows how.

Undoing a deletion brings the annotation back. Only the browser that undoes it can
tell where the annotation was, so that browser asks the service to attach it again.
Yjs would show it in place in that browser alone, so we turn that feature off.

Whether an annotation has been **touched** is worked out by comparing its current
words with the original ones. Unlike today, changing a word and then changing it
back does not count.

Relative positions work only within one draft's Yjs document. Versions therefore
store plain offsets, captured together with the text. A new draft, or a restored
version, turns them back into relative positions exactly. Only text edited
outside the app needs a search for the original words, and the annotation is
detached if they are not found.

An annotation on a deleted scene is not in versions, but is kept for when the scene
is restored. When an agent's work lands, its annotations are attached where the
core's rules put them in its workspace.

## Structural edits

Structural edits change the tree: adding, moving, renaming, or deleting a node.
The browser sends a request, and the service applies them one at a time. Each
request says what the author wants, using node `$id`s, because a rename can change
an address. It also gives the tree revision that the author was looking at. For
example: move this scene after that one, as of revision 41. The service logs which
node each structural edit changed, so it can tell what has changed since.

The service rejects a request only when it conflicts with a change to the same
part of the tree:

| Meanwhile, someone else | Result |
| --- | --- |
| Changed something unrelated | Apply both |
| Edited text inside a node being moved or renamed | Apply both |
| Renamed a node being moved, or moved a node being renamed | Apply both |
| Moved the same node, or renamed the same node | Reject, and show the current place or name |
| Used the same slug | Apply both, and change one slug |
| Moved or deleted the neighbor it was to be placed after | Reject, and show the current order |
| Deleted the destination | Reject, and offer to restore it |
| Is typing in a node being deleted | Ask before deleting |
| Added something inside a node being deleted | Ask before deleting |
| Restored an earlier version | Reject |

- The browser waits for the service before showing a structural edit, so the
  tree never changes and then changes back.
- Structural edits are disabled while disconnected. Text edits can wait, but a
  move planned against an old tree may no longer make sense.
- Each request has an ID, so a retry is not applied twice.
- **Ctrl+Z undoes only typing.** After a structural edit, the author is offered
  [Undo](client-ui.md#undo) instead. It is another structural edit: a restore, or a move back.
  So it can be refused if someone else has changed the same thing since.
- Open tabs follow a node's `$id`, so moving or renaming a scene does not disturb
  anyone's editor, cursor, or scroll position.

**Type guides** are advisory. Content that does not match its guide is still
valid, so changing a guide cannot invalidate content.

### How browsers learn that the tree changed

After saving a new tree, the service sends it to everyone in the draft over the
same WebSocket that carries the text. The message holds the whole tree, its
revision number, who changed it, and a short summary. The browser replaces its
tree if the revision is newer than its own, and otherwise ignores the message.

A browser that missed messages needs only the latest one. When it reconnects, it
sends its revision, and the service replies with the current tree if it is newer.
When opening a draft, the browser starts listening before it asks for the tree,
so that no change falls in between.

### Keeping the tree and text in step

- The service saves a new node and its texts in one Postgres transaction.
- It sends the text first and then the tree. A browser ignores text that is not in
  the tree. If a text has not arrived yet, it looks empty, and typing in it is safe.
- Deleting a node changes only the tree. Its text stays, so it can be restored.

## Deleting and restoring

If someone deletes a scene that another author is editing, that author's tab
stays open and keeps saving what they type:

> **Ana deleted this scene.** Your writing is still being saved, but it is no
> longer in the script. **Restore** · **Close**

- The service keeps the deleted part of the tree, with its IDs and its place.
  Restoring it is an ordinary structural edit.
- It returns to the same place if its neighbors are still there, and otherwise
  to the end of its collection. If its parent is gone, the author chooses. A scene
  that was deleted together with its act comes back with the act.
- Deleted items appear in a "Recently deleted" list. At first they are kept
  without a time limit.

**Permanent removal** is different. It is for cases such as a pasted password or
a legal request to erase personal data. The text would also be in versions,
exports, and backups. At first, authors can permanently delete only a whole
project, and anything narrower is done by hand.

## Saving

- The browser sends small text edits about three times a second, and shows "Saved"
  only after Postgres has stored them. Others see an edit only once it is stored,
  so a longer delay would make live editing feel slow. Unsent edits wait in a small
  local queue.
- Loading a draft reads its latest text snapshot and then applies newer edits.
  Once a version covers about 10,000 edits, the service folds them into a new
  snapshot, in one transaction. It [keeps the edits](service.md#keeping-every-edit), so
  a mistake in folding cannot lose anything.
- We write this storage code ourselves. It protects people's writing, so it needs
  tests that inject a crash at each step, as the [journal](../core/journal.ts)
  has now.

Postgres holds:

| Data | One row per | Kept |
| --- | --- | --- |
| Tree | Draft: JSON and its revision | Replaced by each structural edit |
| Annotation | Annotation in a draft | Until deleted |
| Text edits | Save: the Yjs update, its author, and its time | Permanently, for now |
| Text snapshot | Draft: the Yjs state | Replaced when edits are folded |
| Content | Distinct text or tree, keyed by its hash | Permanently |
| Run | Request to an agent: who asked, what, and its status | Permanently |
| Landing | Piece of agent work, undo, or redo: the versions before and after it, and its conflicts | Permanently |
| Version | Version: the hash of its tree and of each text, its annotations, parents, author, and time | Permanently |

### What drafts and versions cost

Versions work as they do in Git. Each distinct text or tree is stored once, and a
version lists the hashes it uses. All drafts of a project share this history.

| Creating | Adds |
| --- | --- |
| A version, after editing one scene | That scene's text, a list of hashes, and its annotations |
| A draft | One small row. Its live tree and Yjs document are created when someone first edits it. |

For the *Earnest* fixture, as Postgres stores them, the list of hashes is about 21 KB
and the tree about 15 KB. The Yjs document is about 140 KB. A draft that has been edited
therefore adds about 155 KB. The Yjs document cannot be shared, because each draft's copy changes
independently.

An hour of steady typing by one author adds about 1.4 MB of text edits, which
we keep. While that draft is open, it takes about 0.8 MB of the server's memory.
Deleted text leaves a small trace in the Yjs document, so an old draft grows slowly.
The [spike](../spikes/live-draft/README.md#size-and-memory) has the measurements.

## Versions

The service creates a version:

- when an author sends a request to an agent, and when the agent's changes land;
- 5 minutes after the last edit, and every 15 minutes while people keep editing;
- before a risky change: deleting a node, restoring an old version, or deleting 200
  characters or more at once.

[service.md](service.md#when-to-save-a-version) explains these rules, which are easy to
change. An author never has to remember to save, or to end a turn.

Versions hold plain text, not CRDT data, because a CRDT does not keep deleted
text by default. The tree, text, and annotations must be captured at the same
moment. Each turn records the versions before and after it, so we
can always show what it changed.

Restoring a version makes a new edit that changes the live text back. Replacing
the live CRDT data with an old copy would confuse anyone still connected.

CRDT data never leaves its draft. New drafts and agent workspaces start from the
plain text of a version, and merging compares plain text.

## Agent work

The main scenario is authors on a call making small edits while one agent works
on a larger task.

1. An author sends a request. The service saves a version and creates an agent
   workspace from it.
2. The agent works there. Authors keep editing, and can see "Agent is working on
   Act 2". Nothing is locked.
3. When the agent finishes, the service merges the authors' changes since step 1
   into the **workspace**, so any problems stay out of the draft.
4. If authors changed anything meanwhile, a short **reconcile run** follows, even if
   the merge had no conflicts.
5. The result must pass the project's structural checks. It then lands in the
   draft as ordinary edits, in one unit.

For each text, the merge compares the starting version, the agent's text, and the
authors' text:

| Since the agent started, authors changed | Result |
| --- | --- |
| Nothing in this text | Use the agent's text |
| A different part of it | Combine both |
| The same words | Keep the authors' text, and start a reconcile run |

If the agent deleted a scene that authors have since changed, the scene is kept
and the deletion is shown as a suggestion.

**The reconcile run** is a new, small agent task. It gets the original request,
both sets of changes, and any conflicts. It resolves conflicts and looks for problems of
meaning, such as a character who has been renamed. It treats the authors' edits
as deliberate. If authors changed something during the run, a second one follows. Then
everything that is clean lands, and the rest is shown as suggestions.

Conflicts alone do not show whether it is needed. If the agent renames a character while
an author writes a new line that uses the old name, nothing conflicts. In the
[`agent-landing` spike](../spikes/agent-landing/README.md#stage-4-a-real-agent), this run
fixed such problems every time, and used about 2,000 tokens when there were none.

**Someone typing nearby** does not hold up the work. Typing that has reached the service
counts as an author's change, which the merge keeps. Typing still on its way survives
too, because a Yjs edit deletes only characters that it has seen. The
[`agent-landing` spike](../spikes/agent-landing/README.md#stage-2-land) tested this.

**Several agents** land one at a time, each merged with the result of the one
before.

**Stop.** Each run has a status in Postgres. After an author presses Stop, the
service asks the model nothing more for that run and never lands its work, even
if the agent itself cannot be cancelled. Landing checks the status in its own
transaction, so Stop and landing cannot both succeed.

**Any agent loop** can be used. An agent needs only tools that read and edit its
workspace, and nothing is added to its conversation while it works.

### Seeing and undoing agent changes

Agent changes are accepted by default.

- After landing, authors see a short summary, such as "Agent updated 14 passages.
  1 needs a look. View · Undo".
- The inline diff shows one turn at a time, compared with its own starting point,
  so other people's edits do not appear in it.
- Undo works on one text or a whole turn, and reverses only that turn's changes. Where
  an author has since changed the agent's own words, those words stay, and the author
  can choose the original ones instead.
- Undo merges the version before the turn into the draft, with the version after it as
  the base. Redo is the reverse. Both always start from the turn itself, never from an
  earlier undo, so repeating either is harmless. The
  [`agent-landing` spike](../spikes/agent-landing/README.md#stage-3-undo) tested this.

## Merging

Landing agent work, undoing it, and merging one draft into another share the same
three-way merge. It matches nodes and annotations by `$id`, and texts by text ID. It is
in [merge.ts](../core/merge.ts): a function from three versions to a merged one and a
list of conflicts, with no storage of its own. It also says which texts both sides
changed, and how to change the draft's texts into the merged ones. In each version,
annotations are a list beside the tree, not part of it.

Authors meet a merge as something they already know: going through marked-up
copies and deciding what to keep. Where two versions overlap, they can keep one,
use the other, or ask an agent to blend them. The merge can take as many turns as
it needs before the author accepts it.

## Conversations

- Each draft has its own conversation, and shares the history from before it
  branched. Each message points to the one before it, so nothing is copied.
- When one draft is merged into another, the destination's conversation
  continues. The other is squashed into one message that summarizes what was
  decided and why, and links to the full conversation, which is kept.

### The unsent message

Authors write a request to an agent together, before anyone sends it. Each draft has one
unsent message, apart from the messages that were sent:

| | Unsent | Sent |
| --- | --- | --- |
| How many | One for each draft | Any number, in order |
| Who can change it | Everyone in the draft, at once | Nobody |
| Where its words are | A text in the draft's Yjs document, with an ID of its own | A row in Postgres |

- It is saved, shared, and undone like any other text. But it is not in the tree, so it is not
  in versions, exports, or an agent's workspace, and merging drafts ignores it.
- Sending it copies its words to a new row, with who sent it and who helped to write it. Then
  the draft gets a new, empty one, with a new ID. Both happen in one transaction.
- A new draft starts with an empty one.
- <mark>What if Ben is still typing when Ana sends it? His last words must not disappear. And
  what if two people want to ask different things at once? **Proposal:** allow several unsent
  messages later. Each has its own ID, so how they are stored would not change.</mark>

This is not built. The checks in [service.md](service.md#checking-what-browsers-send) must
allow edits to this text, although it is not in the tree.

## Import, export, and backup

These work now, [from the command line](service.md#import-and-export).

- **Export** writes one version in today's layout: `project.json` and `files/`,
  with short text and annotations inside `project.json`. Anyone who wants Git can
  commit that folder. Text IDs are left out.
- **Import** always creates a new project or draft, and never overwrites one.
  Texts are matched by node `$id` and field name, so a field renamed outside the
  app looks like one text removed and another added. Uploaded files are not
  trusted: limit their size, reject unsafe paths, and validate the project.
- **Backup** uses the hosted database's point-in-time restore, plus scheduled
  exports to storage under a separate account. Backups must include versions and
  conversations, not only the latest version.

Versions keep their parents, authors, and dates, so they could be turned into Git
commits later if that becomes useful.

## Deployment

- One Node server provides the web app, the API, and WebSockets. State is in
  Postgres, so the server needs no persistent disk.
- They share one port, which keeps sign-in cookies and hosting simple. Hocuspocus
  handles only live editing: the server passes it the WebSocket connections for one
  path, `/live`. Vite is only a development and build tool, and shares the port in
  development.
- Agent tools are ordinary functions in the same server, called by the agent loop as
  in [loop.ts](../agent/loop.ts). An agent that runs elsewhere would get the same
  tools through MCP, on another path such as `/mcp`, with its own sign-in and access
  to one workspace only.
- Agents do not use Hocuspocus while they work. When their work lands, the service
  edits Hocuspocus's copy of the draft, so everyone sees the change at once. If agent
  work slows live editing, it can move to its own process.
- Development runs on the local machine without building containers. The npm
  package `embedded-postgres` provides real Postgres without installing it on the
  system. PGlite works, but has only one connection. Its wrapper for sharing it
  among several has a bug that gives wrong answers, as the
  [`live-draft` spike](../spikes/live-draft/README.md#stage-2-survive-crashes)
  found.
- One server is enough at first, and a
  [lock in Postgres](service.md#live-editing) makes sure that there is only one. With several, a change saved by one must reach
  browsers connected to another, for example through Postgres `LISTEN/NOTIFY`.

## What changes in the core

| Now | Change |
| --- | --- |
| [files.ts](../core/files.ts) converts projects to and from files | Used only to import and export |
| [session.ts](../core/session.ts) holds the agent tools, and uses a small [storage interface](../core/storage.ts) | Put Postgres behind it. [git-storage.ts](../core/git-storage.ts) is behind it now. Agent workspaces need only memory. |
| It rejects an edit after any other change | Reject only real conflicts |
| [history.ts](../core/history.ts) reads and writes Git commits | Read and write versions |
| [journal.ts](../core/journal.ts) makes file writes atomic | Database transactions do this |
| [annotations.ts](../core/annotations.ts) maps offsets through every edit | Still used in agent workspaces. Live drafts use relative positions. |
| [merge.ts](../core/merge.ts) merges three versions | Nothing in the app uses it yet. Landing, undo, and merging drafts will. |

For the agent, reading, searching, and editing stay the same. Four tools in
[tools.ts](../agent/tools.ts) are affected:

| Tool | Change |
| --- | --- |
| `changes`, `history` | Refer to versions instead of Git commits |
| `commit` | Removed. The service makes a version when the agent's work lands. |
| `status` | Removed or changed, because there are no uncommitted changes |

## Open questions

- **When to make versions and fold.** The times listed under [Versions](#versions) are
  a first guess. The service will [measure](service.md#measuring) how they work out.
- **Annotations and cut and paste.** Should annotations follow text that is cut
  and pasted? The clipboard could carry them, so that we reattach only when we
  know where the text went, as after an undo. Until then they detach, and keep
  their original words.
- **Offline work.** This design assumes authors are usually connected. Working
  for days without a connection, or reorganizing scenes offline, would need more
  in the browser.
- **Large tasks land all at once.** This avoids a half-finished Act 2, but
  authors wait longer. Would a view of the agent's workspace help?
- **One conflict does not block the rest.** The draft may be briefly
  inconsistent, for example with a character renamed everywhere but one line. Is
  that acceptable?
- **New scene slugs.** A new scene needs a slug before it has a title. When
  should a placeholder such as `new-scene` be replaced?
- **Permanent removal.** What do the law and our authors require before we open
  this to the public?

## Next steps

Each step leaves the tests passing and can be committed separately.

1. **Finish the [`agent-landing` spike](../spikes/agent-landing/README.md).** Can agent
   work be merged into a draft, and undone, while people type? It can. All five stages are
   built, and we are trying its page by hand.
2. **Separate the tools from storage.** Done: `session.ts` holds only the tools, and
   [git-storage.ts](../core/git-storage.ts) keeps the Git code behind an interface.
   Behavior did not change.
3. **Extend the model.** Done: each text has an ID, edits can name nodes by `$id`, and
   the service can put back a removed node with its original IDs. The last is a
   function in [edit.ts](../core/edit.ts), not an edit that agents can make. Nodes can also
   have any fields, as [type-guides.md](type-guides.md#how-the-core-works) describes.
4. **Move the merge into the core.** Done: it is in [merge.ts](../core/merge.ts) and
   [textmerge.ts](../core/textmerge.ts), with its tests, and the spike uses it from there.
   What it does has not changed.
5. **Build the service**, as [service.md](service.md) describes. Storage, import,
   export, and live editing are done. Rewrite the `live-draft` spike's storage, live editing, and
   crash tests to production standard. Add import and export, sign-in, and checks on
   the messages that browsers send.
6. **Connect the agent.** Add workspaces, landing, undo, and conversations.
7. **Build the client**, following
   [what the browser must get right](#what-the-browser-must-get-right). This can
   overlap with step 6.
8. **Remove the old path:** `journal.ts`, the Git code in `history.ts`, and the browser
   tests that use LightningFS.

**Tests.** Keep all 40 [regression cards](../eval/regression.md), and rerun them after
steps 2, 3, and 6. They describe what an author asks for and the right result, not how
it is stored, so only the code that opens and checks a project changes. The
[author-then-agent scenario](../eval/scenario.ts) needs to change, because the agent
commits in it. Landing while people type, conflicts, undo, and Stop need new tests.

**Already done.** The [`live-draft` spike](../spikes/live-draft/README.md) found that
"Saved" can be trusted, and that the tree and text work well together while several
people edit. It chose [Hocuspocus](https://tiptap.dev/docs/hocuspocus/server/hooks), an
open source Yjs server, with our own message to confirm that edits are stored. It did
not cover sign-in, checking the messages that browsers send, a hosted database, or
several servers.
