# Findings

**Status: the spike is frozen.** This records what it established, what holds
only in Node, and what remains unproven, as a starting point for project-level
specifications. The [plan](plan.md) and the [README's progress log](README.md#progress-log)
give the detail; [api.md](api.md) and [schema.md](schema.md) are the contracts
as implemented.

## Summary

A play stored as one structural `project.json` plus text files named by node
identity, in a Git repository driven by isomorphic-git, supports everything
the authoring scenario needed. That covers search, quoted-text edits,
annotations that follow the text, renames, moves, insertion, and removal, plus
change reports and commits. Authors' scripts and an AI agent use the same API.
A live model (GPT-6.1-Sol in Azure AI Foundry) used the tools reliably and
cheaply: it passed all 40 regression cards, and the scenario's agent turn
(review the author's commit, act on a note, commit) in six steps.

Everything ran in Node on Windows, on disk and in memory. Three things the
design depends on are unproven:

1. **Merging.** Structure lives in one JSON file, so concurrent structural
   edits on two branches will meet there.
2. **The browser.** LightningFS, IndexedDB quotas, Web Workers, and tab
   ownership were never exercised.
3. **Ownership.** Nothing in the API enforces who may write. Turns took
   turns because the scripts did.

## Established

### Representation

- **Ordered arrays with `$id` and `$slug`** ([schema.md](schema.md)). Order
  is the array's; identity is the UUID; addresses are slugs joined by `/`.
  All 182 original identities, content, and order survived the conversion
  of the Earnest fixture.
- **Text stored by identity** (`files/<shard>/<$id>/<field>.txt`) was the
  most consequential decision. Renames, slug changes, and moves write only
  `project.json`; text files never move, so Git sees no renames, and an
  annotation's target never changes path on disk. It replaced the original
  plan to derive folders from logical paths, which would have made every
  rename a multi-file move.
- **Slugs are explicit.** Retitling never changes an address; `freshenSlug`
  derives one on request, and `setSlug` sets one. Sibling uniqueness is
  checked on a batch's final state, so swaps work in one edit. With the
  current schema the deepest address is 224 characters, inside the
  240-character budget, so the limit is enforced but not yet reachable.
- **Validation of whole projects** reports each issue with its logical
  address ([project.ts](project.ts)). Every edit validates its final state
  before writing.

### One API for authors and agents

- Read tools (`outline`, `read`, `search`, `more`, `describe`), change tools
  (`changes`, `status`, `history`, `commit`), and atomic `edit` batches
  ([api.md](api.md)). Scripts, the console, and the agent adapter all call
  `ProjectSession`.
- **Edit batches** resolve addresses against the revision they were planned
  from, apply in order to a draft, validate the final state, and then write.
  Labels (`@dinner`) refer to nodes inserted earlier in the batch. A failed
  batch writes nothing and names the failing operation.
- **Errors are data** with a code and recovery details: candidates for an
  ambiguous quote, the derived slug for a collision, the conflicting address.
  Agents recovered from them without help.
- **Text matching** folds straight and curly quotes, dash variants, ellipses,
  and any whitespace, including line breaks ([textmatch.ts](textmatch.ts)).
  Replacements keep the original form of words that `find` and `replace`
  spell identically, so an agent typing straight quotes doesn't damage the
  play's typography.
- **Revisions guard against stale edits.** Agents never see them: the
  [adapter](agent/adapter.ts) supplies them, requires a read before the first
  edit of each turn, and again after a commit.

### Annotations

- The contract from the earlier [CodeMirror exercise](../text-editing-annotations/README.md)
  carried over unchanged, adapted narrowly in [annotations.ts](annotations.ts).
  Boundary insertions stay outside, interior insertions join, partial
  replacement clips and marks the annotation touched, and full replacement
  detaches it, even with identical text.
- Annotations follow `replaceText`, survive renames and moves (references
  are by identity), and are detached, not deleted, when their target is
  removed. Each stores its source text and a `sha256:` version, so staleness
  can be derived.
- `changes` reports each annotation's effect (`remapped`, `touched`,
  `detached`) with its line span, so a reviewer sees what happened to notes.

### Changes and history from Git snapshots

- Comparing two snapshots by `$id` ([changes.ts](changes.ts)) reports moves,
  renames, reordering, additions, and removals as such, with no operation
  log. Git stays the only history.
- Line diffs from `@codemirror/merge`, widened to whole words with line
  numbers, let an agent check an edit without rereading the text.
- `history` for one node follows it by identity through moves and renames.

### Crash safety

- A **write-ahead journal** ([journal.ts](journal.ts)) makes each batch all
  or nothing across `project.json` and several text files: blobs first, then
  a journal published by atomic rename, then the files, `project.json` last.
  Reopening replays a published journal and discards an unpublished one.
  Tests inject a crash after every step, including during replay.
- Staging each batch in the Git index was rejected because isomorphic-git
  rewrites `.git/index` in place, so a crash while staging could lose every
  batch since the last commit.
- Writes are confined to `project.json` and paths that `textFilePath` can
  produce, in a directory that must contain `.git` and `project.json`.

### Agents can use it

- **Results:** 40 of 40 regression cards through our own agent loop, in 92 s
  at four cards at a time, with no throttling
  ([run](eval/runs/2026-12-19-agent-regression/summary.md)). Three runs of the
  20 read cards were 60 of 60 correct, with nearly identical costs from run
  to run ([results](eval/runs/2026-12-19-agent-reads-x3/results.md)).
- **Cost:** per-card median tool output totalled 18,027 tokens over the read
  cards, against 26,638 for console sub-agents with the same brief. Each
  model call carries about 2,000 fixed tokens of instructions and tool
  definitions, mostly cached.
- **A short brief, grown only from failures, was enough.** The sentences
  that mattered: copy addresses from results; use `wholeWord` for short
  tokens like `I.1` but not for words; search for the shortest form of a word;
  use `summary=true` and `childCount` for counts; outline narrowly. Advice
  given too broadly backfired (an early `wholeWord` sentence caused a miss).
- **Writer-phrased cards with independently computed keys**
  ([regression.ts](eval/regression.ts)) caught real problems: ambiguous
  answer formats, missed inflections, and costly habits such as deep
  outlines.

### Azure AI Foundry

- **Use a model deployment, not a Foundry agent**, while we run our own loop:
  agent endpoints reject tools supplied with the request.
- **Sign-in with `az login`** works with `AzureCliCredential` given the
  project's tenant. The endpoint, tenant, and deployment live only in
  environment variables, never on disk.
- **Content filtering:** Prompt Shields blocked requests whose user message
  carried an appended format instruction ("reply with only this JSON"),
  treating it as prompt injection. Instructions belong in `instructions`, the
  user message only in `input`. Blocks are reported separately from
  failures.
- **Quota:** the deployment's limits (500k tokens and 500 requests per minute)
  can be read with `az`. A client-side [limiter](agent/limiter.ts) aiming at
  80%, which pauses on 429s and low remaining-token headers, avoided all
  throttling.
- Keeping history client-side (`store: false`) and carrying reasoning
  forward encrypted worked, with up to 96% of input tokens cached.

### Workspaces

- Throwaway repositories are created from the fixture on every run, on disk or
  in memfs, with guarded cleanup ([workspace.ts](workspace.ts)): an owned
  handle, an ownership marker, refusal of links and unexpected paths, and a
  bottom-up walk instead of a recursive delete.

## Established only in Node

These held in Node on Windows and need confirming in a browser:

- **Atomic rename**, which the journal relies on. It holds on NTFS; memfs
  has a bug when a rename replaces a file, worked around by deleting first;
  LightningFS is untested.
- isomorphic-git performance over IndexedDB; every measurement so far is on
  local disk or memory.
- **Browser-safe core.** The core modules use only `randomUUID` from
  `node:crypto` and `join` from `node:path` (both easy to replace), plus a
  synchronous SHA-256 for annotation source versions in
  [project.ts](project.ts). The browser's own hashing is asynchronous, so
  that needs a small synchronous library or async callers.
- macOS and Linux were never tested.

## Not established

- **Merge** (plan stage 4 step 10). Text stored by identity means a text edit
  on one branch and a move on the other touch different files. Two branches
  that both restructure will conflict inside `project.json`, and
  isomorphic-git merges text by line. Whether a JSON-aware merge, a different
  layout of `project.json`, or splitting structure across files is needed is
  open. The storage format may have to change, which is why it is versioned
  (`$format`).
- **Ownership and turn handoff.** Both turns commit as one fixed author; the
  agent commits when asked because its brief says so. The README's
  [ownership model](README.md#turn-ownership-branches-and-workspaces) is
  unimplemented.
- **Failure injection around staging, commit, and handoff.** The journal
  covers writes, not commit creation or ownership transfer.
- **Measurements:** storage growth under repeated small edits (every
  structural edit writes a new ~52 KB `project.json` blob to the object
  store, even before a commit), edit and read latency, packing behavior.
- **Reads of past revisions** (`revision` on read tools).
- **Type guides**: project-defined node types and migrations
  ([plan](plan.md#deferred-type-guides)).
- **Remote backup**: pushing to GitHub through a CORS proxy, and the
  distinction between saved locally, committed, and backed up.
- **Browser sign-in for the model.** `az login` does not exist in a browser,
  and keys must not ship to it. Whether Foundry accepts browser-issued tokens
  directly, or a thin forwarding service is needed, is unknown.
- **Cancellation** of an agent turn, multiple tabs, and projects other than
  Earnest.

## Decisions to carry into the specs

- Identity-keyed text storage, explicit slugs, final-state validation, and
  atomic batches planned against one revision.
- One API, used identically by the UI, scripts, and agents; errors as data.
- Annotations by identity with the CodeMirror contract; detach, never guess.
- Git snapshots as the only history; changes computed by identity.
- A write-ahead journal, not the Git index, for crash safety. Verify
  atomic rename on every storage adapter.
- Agents never handle revisions; they read before editing.
- A versioned storage format with a migration path, because merge may change
  it.

## Open questions

- Merge strategy for `project.json` (above).
- Ownership: does the agent work on its own branch, or does the author's
  editing pause while it runs? The answer shapes merge.
- Keeping deep outlines cheap: a length heuristic, or presentation notes in
  type guides ([api.md](api.md#open-questions)).
- Search alternatives as a list (`query: string[]`) for synonyms and
  irregular forms; stemming was rejected for agent search.
- Shorter node identities: a UUID costs about 21 tokens.
- Further match folding, such as accents.

## Reusing the code

The core is well tested (112 tests) and suits copying and tidying rather than
rewriting:

- **Core:** [project.ts](project.ts), [edit.ts](edit.ts), [api.ts](api.ts),
  [changes.ts](changes.ts), [annotations.ts](annotations.ts),
  [textmatch.ts](textmatch.ts), [journal.ts](journal.ts),
  [history.ts](history.ts), [serialize.ts](serialize.ts). Make it browser-safe
  as noted above.
- **Agent:** [loop.ts](agent/loop.ts), [adapter.ts](agent/adapter.ts),
  [tools.ts](agent/tools.ts), [limiter.ts](agent/limiter.ts),
  [instructions.ts](agent/instructions.ts). The quota lookup and transcript
  writer use `az` and Node file access, and stay with Node tooling.
- **Evaluation**, Node only: the regression set, runners, checks, and the
  scenario. Keep these runnable against the production core.
- **Spike-only:** [workspace.ts](workspace.ts) and its cleanup guards, the
  console ([explore.ts](explore.ts)), and the fixture setup.

## How the spike worked

Small commits, each discussed, implemented with focused tests, evaluated with
writer-phrased cards run by fresh agents, and committed separately. Adding a
brief sentence only when a card failed kept the brief short. Computing
answer keys independently of the API's own code, and checking edits by
comparing whole projects, kept evaluations honest. Running every card through
the real model, within its quota, made cost and reliability measurable rather
than anecdotal.
