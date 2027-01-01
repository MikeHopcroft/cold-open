# Agent landing

**Status: in progress.** Stages 1 to 4 are done, and the page for stage 5 is ready to try.
See the [findings](#findings).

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

To make the random tests longer, set `ROUNDS` (undoing), `LANDINGS`, or `KILLS`. On a Mac,
use `caffeinate -i npm test` for long runs. The tests start Postgres in its own process,
with its data in a temporary folder, and remove both afterwards.

The tests never call a model. To run the tasks with the real one, which costs tokens, sign
in with `az login`, set the variables that [foundry.ts](../../agent/node/foundry.ts)
describes, and run `node experiment.ts <folder> tasks rename directions combine quiet`.
Transcripts go into the folder.

| File | Purpose |
| --- | --- |
| [core/textmerge.ts](../../core/textmerge.ts) | Merges two sets of changes to one text |
| [core/merge.ts](../../core/merge.ts) | Merges two sets of changes to a whole project |
| [core/merge.test.ts](../../core/merge.test.ts) | Stage 1. Runs with the core's tests, in the repository root |
| [store.ts](store.ts) | Drafts, versions, landing, and undo in Postgres |
| [server.ts](server.ts) | The live draft, and landing for everyone connected |
| [land.test.ts](land.test.ts) | Stage 2: landing while people type |
| [undo.test.ts](undo.test.ts) | Stage 3: undo and redo |
| [workspace.ts](workspace.ts) | An agent's own copy of a draft, with today's tools |
| [run.ts](run.ts) | One request to an agent, from start to landing |
| [workspace.test.ts](workspace.test.ts), [run.test.ts](run.test.ts) | Stage 4, with a scripted stand-in for the model |
| [tasks.ts](tasks.ts), [experiment.ts](experiment.ts) | Stage 4, with the real model |
| [page/](page) | Stage 5: the page, its server, and its tests |
| [agents.ts](agents.ts) | What everyone in a draft sees of its agents |
| [scripted.ts](scripted.ts) | A free stand-in for the model, for the page |
| [crash.test.ts](crash.test.ts) | Stages 2 and 3: killing the server while it lands or undoes work |

The agent loop, its tools, and its instructions come from [agent/](../../agent), unchanged.
The rest is copied from `live-draft`. So are the store and the server, apart from
landing and undo.

### Try the page

Run `npm run page`, and open the two addresses that it prints in two windows, side by side.
The scripted agent is free, and understands two requests:

- "rename Bunbury to Bosworth", or any other two names;
- "cut the stage directions", for the scene that is open.

It takes 4 seconds over each step, to leave time to type. Set `PACE` to change that, in
milliseconds.

To use the real model too, sign in with `az login`, and load the variables that
[foundry.ts](../../agent/node/foundry.ts) describes. If they are in a file:

```sh
node --env-file="$HOME/.config/cold-open/foundry.env" page/start.ts
```

To test the page in two browsers, run `npm run test:page`, which needs the browser from
`npx playwright install chromium`.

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

- [x] Undoing a whole turn, or one text, keeps what authors have written since.
- [x] Undoing twice, or undoing an undo, does what an author would expect.
- [x] Two agents' turns can be undone in either order.

**Decided:** undo uses the same merge as landing.

### 4. A real agent

- [x] The agent works in a copy in memory, using today's tools.
- [x] It does a larger task while scripted authors edit nearby.
- [x] A reconcile run settles the conflicts.
- [x] After Stop, nothing lands.

**Decided:** check the work whenever authors changed anything, even if the merge had no
conflicts. Check a second time if they changed something during the first check.

### 5. Try it by hand

Checked by tests in Chromium:

- [x] Your cursor and scroll position stay put when work lands, or is undone, above, in,
      and below what you can see.
- [x] What you type meanwhile is all there.
- [x] Everyone sees what the agent is doing, and anyone can stop or undo it.

To judge by hand:

- [ ] Is it unpleasant when words change near your cursor?
- [ ] Is it clear what the agent did, and is Undo easy to trust?
- [ ] Is "needs a look" clear, when undo keeps words that you changed?
- [ ] Is the wait acceptable, when you cannot see the work until it lands?

**Decide:** whether it feels safe.

## Measure

- Time to merge and land: see [stage 2](#stage-2-land).
- Tokens used by reconcile runs: see [stage 4](#stage-4-a-real-agent).

We also meant to measure how often work conflicts, by how long the agent took and how busy
the authors were. We dropped that, because simulated authors would only show how the
simulation behaves. Nothing conflicted when landing in the 12 final runs of stage 4. Real
use will tell us more.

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

**Undo can use the same merge**, as [stage 3](#stage-3-undo) shows.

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
| The diff library sometimes lined up a space instead of a word. The word then looked deleted and typed again, so its note fell off. | Compare close changes again, and keep as many words as possible. |
| Both sides added the same words, which then appeared twice. This happened when redoing after an undo that was partly blocked. | Use them once. If they are only similar, they conflict. |
| Two additions met when the words between them were deleted. | Add a space. |

**Limits that we accept:**

- If both sides change a slug, the draft's is kept and nothing is reported, because
  authors never see slugs.
- Combined text can be wrong in meaning. The merge lists every text that both sides
  changed, for the reconcile run to check.

**Speed.** Merging all of *Earnest* takes about 6 ms. A scene of 13,000 characters in
which the agent changed every word took about 110 ms. If that is common, merge on
another thread, because live editing waits meanwhile.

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

### Stage 3: undo

**Undo removes only the agent's changes, and keeps what authors have written since.** It
merges the version before the agent's work into the draft, with the version after it as
the base. Redo is the same the other way round. With no edits in between, both give back
exactly the earlier project, with its notes, scene order, and deleted scenes. This also
holds for two agents' turns, undone in either order.

On the rewritten speech from stage 1, if the author has since:

| The author | Undo |
| --- | --- |
| Written something after the agent's words | Restores the original, and keeps the addition |
| Put one of the original sentences back by hand | Restores the original exactly |
| Changed one of the agent's words | Keeps that phrase, restores the rest, and reports both versions |

**When undo is partly blocked**, the author can choose the original words instead, for
one text at a time. Scenes need nothing special: one that the agent added, and an author
wrote in, stays until someone deletes it as usual.

**Always undo from the original landing.** We first made redo "undo the undo". But an
undo that was partly blocked changes only part of the turn, so the rest could never be
undone later. Starting from the landing each time is simpler. Pressing Undo twice, or two
people pressing it at once, is the same as pressing it once. Pressing it again later
finishes whatever was blocked, once nothing blocks it.

**How we know.** In 5,000 random rounds of three turns and eight undos or redos each,
with edits in between, no author's word was lost. We also killed the server at five steps
of undoing, and broke the code in 17 ways, all of which the tests catch.

**Limits that we accept:**

- If agents' words sit side by side and their turns are undone and redone in different
  orders, a word can stay behind (46 times in 40,000 undos and redos) or a note come off
  (11 times).
- A scene that the agent deleted comes back with what was written in it since. So if
  someone went on writing there, it is not exactly the scene from before.
- An author's note on the agent's words comes off when those words go. It keeps its
  quote.

**For the page:** every landing records what it undid, or brought back, so the page can
tell which button to show.

### Stage 4: a real agent

**The agent's work landed correctly in all 12 final runs, while an author edited nearby.**
No edit by the author was lost, and nothing conflicted when landing. Each of four tasks ran
three times with `gpt-6.1-sol`. A script made the author's edits between the agent's steps,
and one more while it checked its work.

**The check is worth its cost.** After the merge, the agent gets a new, short conversation.
It is told the request, what it said, what authors changed meanwhile, what it changed, and
any conflicts. It can then use its tools on the merged project. Without the check, this is
what would have landed:

| Task | Without the check | With it |
| --- | --- | --- |
| Rename Bunbury to Bosworth in the whole play | The author's two new mentions of Bunbury stayed | All renamed |
| Shorten the stage directions in four scenes | Two that the author had just written were too long | All short, and the author's new gestures kept |
| Combine two scenes | Both scenes stayed, because the author had written in the one to be deleted | Combined, with the author's new line and beat moved across |
| Shorten directions, while the author worked elsewhere | Nothing wrong | Nothing changed |

**Conflicts are the wrong signal.** In the rename, the merge found no conflict, and both
sides had not even changed the same text. Only the meaning was wrong. So the agent checks
its work whenever authors changed anything, and not only when something conflicts.

**What it costs**, in input tokens. About three quarters were cached:

| Task | The work | The checks | Time for the work, and the checks |
| --- | --- | --- | --- |
| Rename | 27,000 | 26,000 to 34,000 | 20 s, 16 to 21 s |
| Stage directions | 36,000 | 19,000 to 22,000 | 36 s, 21 to 27 s |
| Combine | 18,000 | 30,000 to 40,000 | 19 s, 22 to 25 s |
| Directions, author elsewhere | 28,000 | 4,000 | 28 s, 6 to 11 s |

At first, a check with nothing to fix cost 15,000 to 20,000 tokens, because the agent read
the scenes again. Telling it to use no tools if the lists already show that all is well
brought that down to about 2,000. That made a second check affordable, which catches what
authors write during the first.

**Stop.** A run lands only if it is still marked as running, and that is checked in the
same transaction. In 40 races between Stop and landing, exactly one of them won each time.
The model cannot be interrupted while it is thinking, but it is not asked again.

**Limits, and what this does not show:**

- Four tasks, one model, and an author who follows a script. Whether the agent's writing
  is good was not judged, only whether it did what was asked.
- What authors write during the last check is merged, but not checked.
- If a check changes something, the final message to authors comes from it, and may say
  more about that than about the whole task.
- If the server stops during a run, the run stays marked as running. A real service must
  notice this, and offer to try again.

### Stage 5: try it by hand (waiting for people to try it)

Twelve tests drive two browsers with the scripted agent, and pass. The agent removes 28 stage directions around someone who is reading or writing,
and undo brings them back. Neither moves their line by as much as 2 pixels. Without the
scroll fix from `live-draft`, it moves by 168, and the tests notice.

**The real model works through the page.** Asked to suggest that Lane knows more than he
says, in as few words as possible, it changed one "Yes, sir." to "I know, sir.", and left a
note to say why. It took 18 seconds and 11,000 tokens. A line typed meanwhile was kept, and
Undo restored the rest.

**What the page needed:**

| Problem | What to do |
| --- | --- |
| A new beat in a short scene pushed the text below down by 74 pixels. | Give each part of the page a fixed share of the height. |
| "Make *this* scene darker" means nothing to the agent. | Tell it which scene the author has open. |
| An author took the scripted agent for the real model. | Say which one it is, and what it can do, and label each run. |
| After a check that changed nothing, the agent's message was about the check. | Keep its first message, unless a check changes something. |

**Not covered:** each request starts a new conversation, so "now undo that" or "shorter"
means nothing to the agent. Nothing marks the agent's changes in the text itself.
