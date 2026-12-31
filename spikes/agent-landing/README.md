# Agent landing

**Status: in progress.** Stages 1 and 2 are done: the merge, and landing work in a live
draft. See the [findings](#findings).

## Question

**Can an agent's work be merged into a draft, and undone, while people type?**

An agent works in its own copy of the draft, so when it finishes, the draft has moved
on. This tests the "Agent work" and "Merging" parts of the
[collaboration design](../../docs/collaboration.md#agent-work). The
[`live-draft` spike](../live-draft/README.md) tested the live draft that the work
lands in.

It succeeds if:

1. Nothing an author wrote is lost or changed by landing an agent's work, even if the
   server is killed while landing.
2. Nothing an agent did disappears silently. It lands, or it is reported as a conflict.
3. Undo removes only that agent's changes, and keeps what authors have written since.
4. With a real agent and authors who are busy nearby, most of the work lands without
   anyone having to decide anything.

## Run

Requires Node.js 22.18 or newer. Run `npm install` in the repository root and then
here, and then:

```sh
npm test
```

To make the random tests longer, set `ROUNDS` (merges), `LANDINGS`, or `KILLS`. On a Mac,
use `caffeinate -i npm test` for long runs. The tests start Postgres in its own process,
with its data in a temporary folder, and remove both afterwards.

| File | Purpose |
| --- | --- |
| [text.ts](text.ts) | Merges two sets of changes to one text |
| [merge.ts](merge.ts) | Merges two sets of changes to a whole project |
| [merge.test.ts](merge.test.ts) | Stage 1 |
| [store.ts](store.ts) | Drafts, versions, and landing in Postgres |
| [server.ts](server.ts) | The live draft, and landing for everyone connected |
| [land.test.ts](land.test.ts) | Stage 2: landing while people type |
| [crash.test.ts](crash.test.ts) | Stage 2: killing the server while it lands work |

The rest is copied from `live-draft`. So are the store and the server, apart from
landing.

## Scope

**In:** one project (*Earnest*), one draft, one server, agent workspaces, landing,
undo, the reconcile run, Stop, and a small page.

**Out:** conversations, merging one named draft into another (it uses the same merge),
sign-in, hosting, several servers, and how the agent's changes are best displayed.

## Stages

Each stage can stop the spike. Record what was learned before starting the next.

### 1. Merge

A function from three versions to one, in memory: where the agent started, the draft
now, and the agent's result. It has no storage, and moves to the core once the spike
has proved it.

- [x] Changes to different parts of a text are combined. Where both changed the same
      words, the draft's are kept and the agent's are reported.
- [x] Moves, new nodes, and deletions combine with edits. A scene that the agent
      deleted is kept if authors have changed it.
- [x] Notes stay on their words.
- [x] In long runs of random edits, the result is always a valid project, holds every
      word the authors have, and either holds or reports every word of the agent's.

**Decided:** the results read well enough to go on. When part of a text conflicts, give
up only those words, not the whole text.

### 2. Land

- [x] The result reaches everyone as one change, while they type.
- [x] Text typed between merging and saving is kept.
- [x] Killing the server at any step leaves the work either landed once or not at all,
      and it can then be landed.
- [x] Someone's place in a text stays at the same words. Stage 5 checks what they see on
      the screen.

**Decided:** do not hold back a text because someone is typing in it. It protects nothing.

### 3. Undo

- [ ] Undoing a whole turn, or one text, keeps what authors have written since.
- [ ] Undoing twice, or undoing an undo, does what an author would expect.
- [ ] Two agents' turns can be undone in either order.

**Decide:** whether undo can use the same merge.

### 4. A real agent

- [ ] The agent works in a copy in memory, using today's tools.
- [ ] It does a larger task while scripted authors edit nearby.
- [ ] A reconcile run settles the conflicts.
- [ ] After Stop, nothing lands.

**Decide:** what the reconcile run needs to be told, and whether it is worth its cost.

### 5. Try it by hand

- [ ] Watch an agent's work land while you type, and undo it.
- [ ] Your cursor and scroll position stay put.

**Decide:** whether it feels safe.

## Measure

- How often work conflicts, by how long the agent took and how busy the authors were.
- Time to merge and land.
- Tokens used by reconcile runs.

## If it fails

| Problem | Next option |
| --- | --- |
| Merged passages read badly | Keep one side's whole passage, and offer the other as a suggestion |
| Conflicts are common | Split large tasks into smaller ones that land separately |
| Landing disturbs people who are typing | Show the agent's work as suggestions, and let authors accept them |

## Findings

### Stage 1: merge

**The merge loses nothing an author wrote, and reports whatever it cannot use of the
agent's.** In 5,000 random rounds, two sides made up to 40 and 80 edits to the same
project, and the agent's work was then undone after more edits by an author. Every word
was different, so the test could follow each one. Every result was a valid project. We
broke the code in 31 ways, and the tests now catch all of them.

**Undo can probably use the same merge.** Undoing means merging "before the agent" into
the draft, with "after the agent" as the base. With no edits in between, it gives back
exactly the earlier project. Stage 3 tests whether it does what authors expect.

**How it treats text.** It compares whole words, so two changes to one word conflict
instead of being mixed letter by letter. Changes with fewer than three unchanged words
between them count as one. Without that, a sentence that the agent rewrote would be
mixed with an author's edit inside it. On a speech from *Earnest* that we rewrote as an
agent might:

| Meanwhile, the author | Result |
| --- | --- |
| Changed a word that the agent left alone | Both |
| Added a stage direction between the agent's changes | Both |
| Cut the last sentence, while the agent added stage directions | Both |
| Changed words, while the agent only moved line breaks | Both |
| Changed one word in a rewritten sentence | The author's sentence stays. The rest of the rewrite lands, and still reads well around it. |

**What the random test found:**

| Problem | What we do |
| --- | --- |
| Two people wrote at the same place, and their words ran together. | Combine them only if there is a space or line break between. Otherwise they conflict. |
| The agent edited a scene and then deleted it. Its edits came back when the scene was kept. | Ignore text that a version no longer uses. |
| A note fell off a word when the words on both sides of it changed. | Notes follow the exact changes, not the larger ones used to find conflicts. |
| Undo did not put back a note that the agent's edit had detached. | If the draft did not detach it, use where it was before. |

**Limits that we accept:**

- A note can come off a word that is still there, if the words around it changed in a
  way that the diff library lines up badly. This happened 28 times in about 10,000
  merges of heavily edited text.
- If both sides change a slug, the draft's is kept and nothing is reported, because
  authors never see slugs.
- Combined text can be wrong in meaning. The merge lists every text that both sides
  changed, for the reconcile run to check.

**Speed.** Merging all of *Earnest* takes about 6 ms.

### Stage 2: land

**An agent's work can land in a draft while people type in it.** Three authors typed
about 3,600 words, one letter at a time and with dropped connections, while 450 pieces
of work landed around them. The agent changed words and rewrote whole paragraphs in the
same two scenes. Every word that an author typed was still there, in one piece.

**It lands completely or not at all.** We killed the server at 12 steps of landing, and
at 100 random moments. Afterwards, either all of the work was stored or none of it, and
asking again landed it exactly once. We broke the code in 17 ways, and the tests caught
each one.

**How it works.** The agent's result is stored as a version whose parent is the version
that it started from. Landing is one transaction. It locks the draft, merges, and then
writes the version before, the text changes as one Yjs edit, the new tree and notes, the
version after, and a record of the landing. People can go on saving text meanwhile.

**Holding back is not needed.** The design said not to touch a text that someone is
typing in. We built that, by paragraph, and then removed it:

- If someone's typing has reached the server, the merge already treats it as their
  change, and protects it.
- If it has not, the server cannot know to hold anything back. But a Yjs edit deletes
  only the characters that it has seen, so the typing survives anyway.

In a crowded test, holding back kept out about 265 of the agent's 360 word changes, and
saved nothing. What is left is a matter of comfort: whether it is unpleasant to see words
change near your cursor. Stage 5 can judge that.

**Worth knowing for later:**

- The structural log has a row for each node that the agent changed. So an author who
  was moving the same scene is told that the agent just moved it.
- What the agent deletes appears under "Recently deleted". If someone was typing there
  too late for the merge to see it, their words are kept with the scene.
- If the database refuses the work, trying again would block everything else in that
  draft. So the server tries again only after a lost connection or a busy database.
- The merge uses the server's main thread for about 6 ms.

**Speed.** With a local database, landing took about 31 ms, and at most 56 ms.
