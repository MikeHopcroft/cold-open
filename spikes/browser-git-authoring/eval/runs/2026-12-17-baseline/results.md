# Baseline run: read tools, 2026-12-17

**Agent:** the design assistant, acting as an expert ceiling with full design
context. **Tools:** the [console](../../../explore.ts) over the fixture, using
only `outline`, `read`, `search`, `more`, and `describe`. **Cards:** all 48
read-only [candidates](../../cards.md) (groups A to G). Transcripts are the
per-card files in this folder. Token counts are `o200k_base` tokens of the
compact JSON each call returned.

Each console run was a new process, so cursors did not carry across rounds of
calls; later rounds re-ran queries with a larger `limit` instead.

**Totals:** 91 calls and 62,855 output tokens. 43 cards succeeded, 4 succeeded
only with prior knowledge or a lucky guess, and 1 failed.

## Results

Outcome: ✅ answered from tool outputs; ⚠️ answered, but relied on design or
play knowledge a fresh agent may lack, or is likely to miss part of the
answer; ❌ not answerable as asked.

| Card | Outcome | Calls | Tokens | Notes |
| --- | --- | --- | --- | --- |
| A1 | ✅ | 1 | 244 | 3 acts: 10, 14, 7 scenes. |
| A2 | ✅ | 1 | 1,356 | 14 entries; `$id`s are about 22% of tokens. |
| A3 | ✅ | 10 | 1,463 | Descriptions need one `read` per character. |
| A4 | ✅ | 1 | 2,996 | III.3 and III.7, 7 beats each. |
| A5 | ✅ | 1 | 2,995 | I.2, 13,487 characters. |
| A6 | ✅ | 1 | 73 | |
| A7 | ✅ | 6 | 1,163 | 80-character previews cut every beat; one `read` per beat. |
| A8 | ✅ | 1 | 119 | |
| A9 | ✅ | 1 | 2,998 | 137 beats, summed by the agent. |
| A10 | ✅ | 1 | 2,995 | Act III, summed by the agent (26,840 characters). |
| B1 | ⚠️ | 2 | 337 | I.3, line 9. Relies on knowing speaker headings are `NAME.` |
| B2 | ✅ | 1 | 234 | I.3, line 51. |
| B3 | ✅ | 1 | 1,206 | I.6, III.5, III.7; grouped by the agent from 20 matches. |
| B4 | ✅ | 2 | 692 | First in the I.2 title; explained from I.2 line 252. |
| B5 | ⚠️ | 2 | 279 | Searched "Ernest John" from knowledge of the play. |
| B6 | ✅ | 1 | 6,827 | 7 titles found among 110 matches; the outline is cheaper. |
| B7 | ✅ | 2 | 3,759 | 58 matches include titles and beats; 44 are in scene text. |
| B8 | ✅ | 2 | 244 | Case-sensitive: the lowercase phrase found only a beat. |
| B9 | ✅ | 1 | 3,523 | 18 beats, filtered by the agent from 55 matches. |
| B10 | ✅ | 1 | 334 | I.5, lines 30 and 31. |
| C1 | ✅ | 3 | 315 | Straight-apostrophe `didn't` finds nothing; the text has `didn’t`. |
| C2 | ✅ | 2 | 463 | |
| C3 | ✅ | 3 | 1,050 | Needs `lineCount` before reading the end. |
| C4 | ✅ | 2 | 1,094 | 36 lines fit the default. |
| C5 | ✅ | 2 | 517 | |
| C6 | ✅ | 3 | 287 | "both parents" fails; "lose both" works. |
| D1 | ⚠️ | 1 | 7,134 | 15 scenes from 152 heading matches; relies on the `CECILY.` convention. |
| D2 | ⚠️ | 9 | 715 | One search per speaker heading; relies on the heading convention. |
| D3 | ✅ | 2 | 871 | Beats 2 and 3 cover the cigarette case. |
| D4 | ✅ | 1 | 185 | I.4, line 90. |
| D5 | ✅ | 1 | 1,308 | II.14, III.1, III.3. |
| D6 | ✅ | 1 | 2,995 | Numbering is consistent. |
| E1 | ✅ | 2 | 449 | Full line confirmed unique; `polite` alone is unique in its field. |
| E2 | ✅ | 2 | 398 | Lines 1-33, excluding 35-36. |
| E3 | ✅ | 2 | 282 | |
| E4 | ✅ | 1 | 217 | I.8's beat says "shirt-cuff"; I.10's says only "cuff" and is easy to miss. |
| E5 | ✅ | 1 | 386 | |
| F1 | ✅ | 1 | 2,112 | 30 matches. |
| F2 | ✅ | 1 | 1,427 | `to` clipped to 402. |
| F3 | ✅ | 1 | 2,996 | |
| F4 | ✅ | 1 | 2,996 | Via the outline; search cannot target titles. |
| F5 | ✅ | 2 | 285 | `not_found`, then the outline. |
| F6 | ✅ | 1 | 26 | |
| F7 | ❌ | 2 | 139 | Hard-wrapped text: a phrase crossing a line break cannot be found. |
| G1 | ✅ | 2 | 221 | |
| G2 | ✅ | 1 | 58 | The error does not name the scene's text field. |
| G3 | ✅ | 1 | 57 | The error does not suggest nearby slugs. |
| G4 | ✅ | 1 | 35 | |

## Findings, ranked by impact

1. **Literal matching misses ordinary typing.** Straight apostrophes do not
   match the text's `’` (C1), and phrases crossing hard-wrapped line breaks
   cannot be found (F7). Both will break `replaceText` and `annotate`, which
   use the same matching. *Proposal:* match quotes typographically
   (`'` ≡ `’`, `"` ≡ `“”`) and treat any run of whitespace in the query as
   matching any whitespace run in the text, including newlines. Report the
   exact matched text so edits stay exact.
2. **"Which" and "how many" questions pay for every match.** D1 (7,134
   tokens), B6 (6,827), B9 (3,523), and B7 (3,759) needed only addresses or
   counts. *Proposal:* a summary mode for `search` that groups counts by
   scene or by field, and a way to restrict fields, for example
   `fields: ['text']` or titles only.
3. **Short texts cost a call each.** Characters' descriptions (A3, 10 calls)
   and beat texts (A7, 6 calls) are under about 120 characters, yet
   `outline` previews stop at 80. *Proposal:* show short inline text fields
   whole in `outline` entries, or raise the preview limit to cover typical
   beat summaries.
4. **Outlines spend tokens on identity and repetition.** `$id`s are about a
   fifth of outline tokens, and full addresses repeat their prefixes.
   *Proposal:* make `$id` opt-in for `outline`, as already noted in the open
   questions, and measure again before considering relative addresses.
5. **Speaker headings are an unstated convention.** Several analysis cards
   (B1, D1, D2) depend on knowing that speakers appear as uppercase `NAME.`
   lines. *Proposal:* state the convention in the agent brief, or expose it
   through `describe`; a fresh agent run will show whether it is discovered
   from reads.
6. **Recovery hints are thin.** `lines` on a scene node (G2) does not name the
   scene's text field, and `not_found` (G3) does not list the existing
   siblings. *Proposal:* include the node's text-field addresses in that
   `invalid_argument`, and the parent's nearest slugs in `not_found`.
7. **Case-sensitive search surprises.** B8 needed a second, capitalized
   query. *Proposal:* a case-insensitive option, already an open question.
8. **Aggregates are left to the agent.** A9 and A10 required summing counts
   from a 3,000-token outline. This is acceptable for now; a fresh agent's
   arithmetic is worth watching.

## Not issues

- Every error code and message pointed to a workable next step.
- Narrative ordering of search results made "first" questions trivial (B1,
  B4, D4).
- `lineCount` in summaries made "last lines" and "exclude the ending"
  questions easy (C3, E2).
