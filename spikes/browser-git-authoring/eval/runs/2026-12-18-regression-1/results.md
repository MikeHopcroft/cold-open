# Regression run 1: results

The first run of the [regression set](../../regression.md). Two GPT-6.1-Sol
agents, given only the [agent brief](../../agent-brief.md), the requests, and
the answer shapes, ran the 20 read cards and the 12 edit cards in parallel.
Their answers were merged into [answers.json](answers.json) and checked with
[check-regression.ts](../../check-regression.ts). Agent notes are in
[notes-read.md](notes-read.md) and [notes-edit.md](notes-edit.md);
transcripts are `<card>.md`.

## Outcome

**31 of 32 passed.** Every edit card passed the file-by-file check, and every
read card but D5.

| Group | Cards | Passed | Calls | Tokens |
| --- | ---: | ---: | ---: | ---: |
| Read | 20 | 19 | 29 | 14,842 |
| Edit | 12 | 12 | 31 | 8,371 |

Calls count project-tool calls in the transcripts; tokens are the console's
count of tool output. The only errors were the expected ones: `not_found` for
F5 and `invalid_argument` for G2, each followed by the intended recovery.

## The failure: D5

"List every scene where muffins are mentioned." The agent searched for
`muffins` and found II.14 and III.1, but missed III.3, where line 253 reads
"devoured every single muffin". Search matches text literally, so a plural
query cannot find the singular. The baseline run had searched for `muffin`.
This is the first card to fail for want of a sentence in the brief, such as
"Search for the shortest form of a word: `muffin` also finds `muffins`."

## Observations

- **`lines` was used where it mattered.** H16 read lines 1-28 to identify
  Lane's first three replies, then edited with `lines: 12-27` and
  `expectedCount: 3`. H7 used `lines: 27-27` to change only the reproachful
  "Mamma!". Both diffs confirmed the result, and neither card read again.
- **Deep outlines from the root are the main cost.** A1 (2,872 tokens) and
  H15 (2,991) used `outline / depth=3`, which lists every scene and
  character when the acts, or Act I's scenes, would do. Together they are
  about a quarter of all tokens in the run. A sentence in the brief, such as
  "Outline the narrowest address that answers the question, at depth 1 first,"
  may fix this; so might a cheaper outline.
- **H14 was refused correctly**, after one call, with no substitute changes.
- **Aggregation is left to the agent.** A10 summed `textChars` by hand
  across 31 scenes; the sums were right.
- **F1 read `totalMatches` from a summary search** (30), not the number of
  groups (24): the intended reading.

All 12 workspaces were removed after checking.
