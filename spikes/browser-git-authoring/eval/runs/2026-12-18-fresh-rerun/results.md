# Fresh-agent rerun: results

One GPT-6.1-Sol agent, given only the [agent brief](../../agent-brief.md),
ran A11, H8, H9, H10, and H15 after the follow-up commit (kept original form
of unchanged words, `lines` on `replaceText`, `position`, brief updates). Its
own report is in [answers.md](answers.md); transcripts are `<card>.md`.

## Outcome

[check-edits.ts](../../check-edits.ts) compared every project file in each
workspace with the expected result:

| Card | Result | Calls (previous run) | Tokens (previous run) |
| --- | --- | ---: | ---: |
| A11 | Correct: II.3 - A Card from Ernest Worthing, identified by `position` | 2 | 4,288 |
| H8 | PASS (all six) | 4 (4) | 1,433 (2,361) |
| H9 | PASS (line break kept) | 3 (6) | 497 (853) |
| H10 | PASS (curly kept) | 2 (5) | 329 (588) |
| H15 | PASS (retitled) | 3 | 948 |

Calls count project-tool calls in the transcript; tokens are the console's
count of tool output. There were no errors.

## Observations

- **Kept original form removed the H9 and H10 workarounds.** Previously the
  agent had to notice the quote-style or line-break note and redo the edit.
  Now one `replaceText` with straight quotes produces the curly apostrophe
  and keeps the line break, and the note confirms it.
- **The agent trusted the diff.** No card read the text again after editing,
  as the brief now suggests.
- **H8 used one `expectedCount=6` edit** after a search and one targeted
  read (lines 34-56) to confirm the speakers, instead of two full reads.
  It did not need `lines`, because every `sir.` in I.1 is Lane's. A card
  where only some occurrences should change would exercise `lines`.
- **A11 cost 4,288 tokens** because the agent used `outline depth=2`, which
  also listed the beats (50 of 74 entries). Depth 1, which it used for H15,
  would have cost about a fifth of that. Both A11 and H15 used `position`
  as intended; in this fixture positions agree with the numbers in titles,
  so the cards do not test telling them apart.
- **Search excerpts sometimes omit the speaker.** In H8, two matches lacked
  the speaker label within the excerpt, which cost one `read`.

All four workspaces were removed after checking.
