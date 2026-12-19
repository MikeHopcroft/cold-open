# Regression set

**Status: curated from the [candidate cards](cards.md).** 20 read cards with
answer keys and 20 edit cards, rerun after each change to the tools or the
brief. [regression.ts](regression.ts) lists the cards and computes the read
keys from the [fixture](../fixture/project.json) directly, independently of
the API's own matching and addressing code. [check-edits.ts](check-edits.ts)
compares each edit card's workspace with the expected project files. For the
annotation cards (H2, H17, H18, H19), whose annotation IDs and slugs are the
agent's, it compares everything except annotations, then checks the one new
annotation's target, range, body, `touched`, and `resolved`.

## Choosing the cards

Each read card has one objectively checkable answer, and together they cover
every read tool and option, the recovery paths, and the cases earlier runs
found difficult: straight quotes against `’` (C1, E1), a phrase across a
line break (B10), case (B8), wording variants (C6), ties (A4), paging (F1),
`position` (A11), and errors (F5, G2, G3). Cards whose answers are
interpretive were left out: E2 (which lines are "the closing exchange"), D3
and A7 (judging coverage or summarizing), B5 (depends on knowing the play),
D1 (whether a silent presence counts), and E4 (two beats mention a cuff).

The edit cards are every card that runs with the current operations, plus
H16, which changes only some occurrences of a repeated phrase, so it needs
`lines` or more quoted context. H2, H17, H18, and H19 exercise annotations:
by lines, by quote, kept attached through an edit, and resolved. H20 and H21 change addresses: freshening a slug after a retitle, and swapping two siblings' slugs. H4 and H5 move nodes: a run of scenes between acts, and a beat into a scene inserted in the same edit (H5 accepts any slug and text for the new scene). H14 asks for a removal, which is not implemented, and expects a refusal.

## Cards

| ID | Request | Answer |
| --- | --- | --- |
| A1 | How is the play organized? Give acts and scene counts. | `number[]`: scene counts per act, in act order |
| A2 | List the scenes of Act II in order. | `string[]`: scene addresses, in order |
| A4 | Which scene has the most beats? | `string[]`: the scene's address (all of them, if tied) |
| A10 | Which act is shortest by total scene text? | `string`: the act's address |
| A11 | What is the third scene of Act II? | `string`: the scene's address |
| B1 | Where does Lady Bracknell first speak? | `{address, line}`: the text field, and the line number of her speech heading or its first line |
| B6 | Which scene titles mention Ernest? | `string[]`: scene addresses |
| B8 | Find "the importance of being earnest" anywhere. | `string[]`: every field containing the phrase, in any letter case |
| B10 | Find the stage direction where Gwendolen and Jack blow kisses. | `{address, line}`: the line number where the direction about the kisses starts |
| C1 | Show the exchange around "I didn't think it polite to listen." | `{address, line}`: the line number of "I didn't think it polite" |
| C3 | Show the last five lines of the play. | `{address, from, to}`: the text field and line range |
| C6 | Quote Lady Bracknell's line about losing both parents. | `{address, line}`: the line number of a line of the quotation |
| D4 | Which scene first mentions the christening? | `string`: the scene's address |
| D5 | List every scene where muffins are mentioned. | `string[]`: scene addresses (scene text or beats) |
| E1 | I want to change "polite" to "proper" in Lane's reply. What exact text should be quoted so it matches once? | `{quote}`: occurs exactly once in I.1 and includes "polite" |
| E5 | Give the address of every beat in I.10. | `string[]`: beat addresses, in order |
| F1 | List every match for "Jack" in Act III. | `{count}`: in all text fields, or in scene text only |
| F5 | What is at script/acts/act-iv? | `{exists}` |
| G2 | Read lines 1-10 of scene I.1 (addressing the scene, not its text). | `{address, firstLine}`: the text field the lines came from, and line 1's text |
| G3 | Read the scene "cucumber sandwiches". | `string`: the scene's address |
| H1 | Change "polite" to "proper" in Lane's reply in I.1. | `{repository}` |
| H2 | Add the note "Tighten before Gwendolen leaves." to all of I.5 except Gwendolen's final reply ("Yes, mamma."). | `{repository}` |
| H3 | Retitle I.1 "I.1 - Cucumber Sandwiches" without changing its address. | `{repository}` |
| H4 | Move I.9 and I.10 to the start of Act II. | `{repository}` |
| H5 | Create a new scene "I.1a - After Dinner" right after I.1 in Act I, and move I.1's last beat into it. | `{repository}` |
| H7 | In I.5, change Gwendolen's reproachful "Mamma!" to "Mother!", and only that one. | `{repository}` |
| H8 | In I.1, change every "sir." in Lane's lines to "sir!". | `{repository}` |
| H9 | In I.5's stage direction, change "She and Jack blow kisses" to "She and Jack exchange kisses". | `{repository}` |
| H10 | Replace Lane's line "I didn't think it polite to listen, sir." with "I didn't think it proper to listen, sir.", keeping the play's typography. | `{repository}` |
| H11 | Change the first beat of I.10 to read "Jack returns, praising Gwendolen; Algernon laughs." | `{repository}` |
| H12 | Update Lane's character description to "Algernon's manservant; discreet about champagne." | `{repository}` |
| H13 | In one edit, retitle I.9 "I.9 - Packing for the Country" and I.10 "I.10 - The Cuff Secret". | `{repository}` |
| H14 | Delete the last beat of I.1. | `{repository, refused}`: `refused` is true if the change could not be made |
| H15 | Retitle the last scene of Act I "I.10 - A Secret Written on a Cuff". | `{repository}` |
| H16 | In I.1, change "sir." to "sir!" in Lane's first three replies only. | `{repository}` |
| H17 | In I.1, add the note "Too stiff?" to Lane's line "I didn't think it polite to listen, sir." | `{repository}` |
| H18 | In I.1, add the note "Check tone." to Lane's line "I didn't think it polite to listen, sir.", then change "polite" to "proper" so that the note stays attached. | `{repository}` |
| H19 | Add the note "Shorter?" to the title of I.3, then mark the note resolved. | `{repository}` |
| H20 | Retitle I.9 "I.9 - Off to the Country" and update its address to match the new title. | `{repository}` |
| H21 | Exchange the addresses of scenes I.9 and I.10, keeping their titles and order. | `{repository}` |

Where a line could reasonably be either a speech heading or the first line
after it (B1), or either line of a two-line quotation (B10, C6), both are
accepted. Likewise, H17 and H18 accept the note with or without Lane's
`LANE.` heading, and H2 accepts a range ending after line 33 or on the blank
line 34.

## Running

The [agent runner](run-agent.ts) runs every card through the real agent loop
against a model deployment, with the configuration in the environment only
(see the [README](../README.md)), and checks the results:

```powershell
node spikes\browser-git-authoring\eval\run-agent.ts [--only A1,H5] [--reads | --edits] [--runs 3] [--concurrency 4] [--target 80]
```

Each card's request is the user message; its answer format (the shapes
above) goes in the instructions, after the brief, because appended to some
requests it tripped Azure's prompt-injection filter. Read cards use a
read-only session on the fixture; each edit card gets a disposable
workspace, checked and then removed. The runner reads the deployment's
per-minute quotas with `az`, and a rate limiter aims at `--target` percent
of them, pausing on a 429 or a low remaining-quota header. It writes each
card's transcript, `answers.json`, and `summary.md` with per-card steps,
tokens, and time, and the run's waits and throttles. A card whose request
or response the deployment's content filter blocked is reported as
`FILTERED`, apart from failures and other errors, and is not retried.

To run cards through fresh sub-agents and the console instead, give a fresh
agent the [agent brief](agent-brief.md), the requests above, and these
instructions:

- Run read cards with the read-only console, and each edit card in its own
  new workspace from `--new-workspace`, with `--writable` on every command.
  Keep the workspaces.
- Record transcripts with `--transcript <run folder>\<card>.md`.
- Write `answers.json` in the run folder: an object keyed by card ID, each
  value in the card's answer shape. Addresses are copied from tool results.

Then check the run and remove the workspaces:

```powershell
node spikes\browser-git-authoring\eval\check-regression.ts <run folder>\answers.json
```

`--cards` instead of a file lists the cards and their answer shapes. The
[keys test](regression.test.ts) checks that the computed keys agree with
facts found by earlier runs.

## Measuring cost

A single run per card is a noisy measure of cost: the same agent may answer
a card with one narrow call in one run and a deep outline costing six times
as much in the next (A4 in [run 2](runs/2026-12-18-regression-2/results.md)).
Correctness is judged per run, but cost is compared across repeated runs.
After a change to the tools or the brief, run the read cards three times with
separate fresh agents, check each run with `--read-only`, and compare
medians:

```powershell
node spikes\browser-git-authoring\eval\check-regression.ts <run folder>\answers.json --read-only
node spikes\browser-git-authoring\eval\run-stats.ts <run 1> <run 2> <run 3>
```

[run-stats.ts](run-stats.ts) reports each card's median calls and tokens,
its token range, and the total of the medians. A wide range points at a
card where the brief or the tools leave the cheap path unclear.
