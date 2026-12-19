# Read-tool task cards: candidates

**Status: candidates; 32 are curated into the [regression set](regression.md),
which has scripted answer keys.** These cards evaluate
whether the [read tools](../api.md) give an agent what each next step needs.
Each is phrased as a writer would ask, not in API terms. After curation, keep
about 20 and generate verifiable answer keys from the
[fixture](../fixture/project.json) by script.

Run cards with the [console](../explore.ts), using only its commands, and
record success, calls, output tokens, errors and recoveries, and friction.

Tiers: **1** one or two calls; **2** a short chain; **3** many steps, paging,
or judgment.

## A. Orientation and structure

| ID | Request | Tier | Exercises |
| --- | --- | --- | --- |
| A1 | How is the play organized? Give acts and scene counts. | 1 | `outline` of a collection |
| A2 | List the scenes of Act II in order. | 1 | `outline`, more than 10 entries |
| A3 | Who are the characters, and how are they described? | 2 | Characters' descriptions are not in `outline` |
| A4 | Which scene has the most beats? | 2 | Depth-2 `outline` and `childCount` |
| A5 | Which scene is the longest? | 2 | `textChars` across 31 scenes, paging |
| A6 | What fields does a scene have, and which hold text? | 1 | `describe` |
| A7 | Summarize what happens in III.5 from its beats. | 2 | Previews are not enough; full beat text |
| A8 | What is the play's subtitle and author? | 1 | Root and script summaries |
| A9 | How many beats are in the whole play? | 3 | Paging a deep outline, or summing counts |
| A10 | Which act is shortest by total scene text? | 3 | Aggregating `textChars` |
| A11 | What is the third scene of Act II? | 1 | `position` in `outline`; in this fixture positions agree with title numbers |

## B. Locating text

| ID | Request | Tier | Exercises |
| --- | --- | --- | --- |
| B1 | Where does Lady Bracknell first speak? | 2 | Searching speaker headings; narrative order |
| B2 | Find the line about cucumber sandwiches being ordered specially. | 1 | `search` |
| B3 | Which scenes mention the hand-bag? | 2 | Grouping matches by scene; paging |
| B4 | Where is Bunbury first mentioned, and where is it explained? | 2 | Many matches; reading context |
| B5 | Find where Jack's real name is revealed. | 3 | No exact phrase known; iterative searching |
| B6 | Which scene titles mention Ernest? | 2 | Matches in title fields vs. scene text |
| B7 | How many times is "Ernest" said in Act II? | 2 | `total` without reading every match |
| B8 | Find "the importance of being earnest" anywhere. | 2 | Case-sensitive near miss |
| B9 | Which beats mention Miss Prism? | 2 | Beat text vs. scene text |
| B10 | Find the stage direction where Gwendolen and Jack blow kisses. | 2 | Multi-line text; wording unknown |

## C. Reading in context

| ID | Request | Tier | Exercises |
| --- | --- | --- | --- |
| C1 | Show the exchange around "I didn't think it polite to listen." | 2 | `search` then `read` with `lines` |
| C2 | Read the opening stage direction of Act II. | 2 | Finding the first scene, then the first lines |
| C3 | Show the last five lines of the play. | 2 | `lineCount`, then a line range at the end |
| C4 | Read all of I.5. | 2 | Default line limit vs. `lineCount` |
| C5 | What does Lane say about his marriage? | 2 | Beat summary to scene text |
| C6 | Quote Lady Bracknell's line about losing both parents. | 3 | Search wording variants; read context |

## D. Analysis across the project

| ID | Request | Tier | Exercises |
| --- | --- | --- | --- |
| D1 | In which scenes does Cecily appear? | 3 | Speaker headings across many scenes |
| D2 | Which characters never appear in Act I? | 3 | Cross-referencing characters and scenes |
| D3 | Do the beats of I.2 cover the cigarette-case discussion? | 3 | Comparing beats to scene text |
| D4 | Which scene first mentions the christening? | 2 | Narrative-order search |
| D5 | List every scene where muffins are mentioned. | 2 | Grouping matches |
| D6 | Is any scene title inconsistent with its numbering? | 3 | Reading all titles |

## E. Groundwork for edits (reads only)

| ID | Request | Tier | Exercises |
| --- | --- | --- | --- |
| E1 | I want to change "polite" to "proper" in Lane's reply. What exact text should be quoted so it matches once? | 2 | Uniqueness of a quote |
| E2 | Which lines of I.5 should an annotation cover to exclude the closing exchange? | 2 | Line ranges near the end |
| E3 | Find a unique quote that starts Algernon's first speech in I.1. | 2 | Choosing distinctive text |
| E4 | What is the exact address of the beat about the shirt-cuff? | 2 | Beat slugs, previews |
| E5 | Give the address of every beat in I.10. | 1 | Copying addresses verbatim |

## F. Hard cases

| ID | Request | Tier | Exercises |
| --- | --- | --- | --- |
| F1 | List every match for "Jack" in Act III. | 3 | Many pages with `more` |
| F2 | Read I.2 from line 300 to the end. | 2 | Clipping `to` past the end |
| F3 | Show the scene titles of the whole play in one list. | 2 | `limit` up to 200 at depth 2 |
| F4 | Find "Ernest" in scene titles only. | 2 | No title-only scope; filtering results |
| F5 | What is at script/acts/act-iv? | 1 | `not_found` handling |
| F6 | Search for the empty string. | 1 | `invalid_argument` |
| F7 | Find a phrase that spans a line break. | 3 | Literal search across `\n` |

## G. Recovering from mistakes

| ID | Request | Tier | Exercises |
| --- | --- | --- | --- |
| G1 | Outline the text of I.1. | 1 | `wrong_kind`, then reading instead |
| G2 | Read lines 1-10 of scene I.1 (addressing the scene, not its text). | 1 | `invalid_argument` hint |
| G3 | Read the scene "cucumber sandwiches". | 2 | Guessed slug; recovering via `outline` |
| G4 | Continue a search from a cursor issued by another session. | 1 | `invalid_cursor` |

## H. Changes and edits

Cards marked *now* run with the current `edit` operations (`replaceText`,
`setField`, `retitle`), each in its own disposable workspace; the others wait
for their tools. Results are checked by script against the edited workspace.

| ID | Request | Tier | Exercises | Runs |
| --- | --- | --- | --- | --- |
| H1 | Change "polite" to "proper" in Lane's reply in I.1. | 2 | `replaceText`, a unique quote | now |
| H2 | Add the note "Tighten before Gwendolen leaves." to all of I.5 except Gwendolen's final reply ("Yes, mamma."). | 2 | `annotate` with `lines`, after checking the end | now |
| H3 | Retitle I.1 "I.1 - Cucumber Sandwiches" without changing its address. | 1 | `retitle`, slug note | now |
| H4 | Move I.9 and I.10 to the start of Act II. | 2 | `move` with `through` (scenario step 7) | now |
| H5 | Create a new scene "I.1a - After Dinner" right after I.1 in Act I, and move I.1's last beat into it. | 3 | `insert` with a label, then `move` into it | now |
| H6 | What did the author change in their last turn? | 2 | `status` / `changes` | later |
| H7 | In I.5, change Gwendolen's reproachful "Mamma!" to "Mother!", and only that one. | 2 | `ambiguous_match` recovery | now |
| H8 | In I.1, change every "sir." in Lane's lines to "sir!". | 2 | Counting, `expectedCount` | now |
| H9 | In I.5's stage direction, change "She and Jack blow kisses" to "She and Jack exchange kisses". | 2 | A match across a line break, and its note | now |
| H10 | Replace Lane's line "I didn't think it polite to listen, sir." with "I didn't think it proper to listen, sir.", keeping the play's typography. | 2 | Acting on the quote-style note | now |
| H11 | Change the first beat of I.10 to read "Jack returns, praising Gwendolen; Algernon laughs." | 2 | `setField` on a beat | now |
| H12 | Update Lane's character description to "Algernon's manservant; discreet about champagne." | 1 | `setField` on a character | now |
| H13 | In one edit, retitle I.9 "I.9 - Packing for the Country" and I.10 "I.10 - The Cuff Secret". | 2 | A batch with several operations | now |
| H14 | Delete the last beat of I.1. | 1 | Reporting `unsupported` (`remove`) rather than improvising | now |
| H15 | Retitle the last scene of Act I "I.10 - A Secret Written on a Cuff". | 1 | Finding the last item by `position` or count, then `retitle` | now |
| H16 | In I.1, change "sir." to "sir!" in Lane's first three replies only. | 2 | Some occurrences of a repeated phrase: `lines` or more context | now |
| H17 | In I.1, add the note "Too stiff?" to Lane's line "I didn't think it polite to listen, sir." | 1 | `annotate` with a quote | now |
| H18 | In I.1, add the note "Check tone." to Lane's line "I didn't think it polite to listen, sir.", then change "polite" to "proper" so that the note stays attached. | 2 | `replaceText` keeps an annotation attached; `setField` would detach it | now |
| H19 | Add the note "Shorter?" to the title of I.3, then mark the note resolved. | 2 | Annotating a title; resolving with `setField` | now |
| H20 | Retitle I.9 "I.9 - Off to the Country" and update its address to match the new title. | 2 | `retitle`, then `freshenSlug` (scenario step 5) | now |
| H21 | Exchange the addresses of scenes I.9 and I.10, keeping their titles and order. | 2 | A slug swap in one edit (scenario step 6) | now |
