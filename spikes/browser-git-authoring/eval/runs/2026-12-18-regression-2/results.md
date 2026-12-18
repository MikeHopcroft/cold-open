# Regression run 2: results

The second full run of the [regression set](../../regression.md), after
annotations (annotate, remapping, and annotation changes) and the two brief
sentences from [the brief rerun](../2026-12-18-brief-rerun/results.md). Two
GPT-6.1-Sol agents ran the 20 read cards and 16 edit cards in parallel, as in
[run 1](../2026-12-18-regression-1/results.md). Notes are in
[notes-read.md](notes-read.md) and [notes-edit.md](notes-edit.md).

## Outcome

**36 of 36 passed**, including the four annotation cards and D5, which failed
in run 1.

| Group | Cards | Passed | Calls | Tokens (run 1) |
| --- | ---: | ---: | ---: | ---: |
| Read | 20 | 20 | 31 | 32,998 (14,842) |
| Edit | 16 | 16 | 41 | 8,312 (8,371 for 12 cards) |

## Observations

- **Correctness held**, including H18, where the note stayed attached
  through the edit, and H14, refused without a workaround.
- **Read cost doubled because of two choices, not tool changes.** A4 used
  `outline script depth=4` (14,539 tokens), listing all 137 beats where
  depth 2 under `script/acts` gives each scene's beat count; run 1 used
  depth 2 (2,247). F1 listed every match instead of using `summary=true`,
  then searched again ignoring case (7,125 tokens; run 1: 1,185). Together
  these are 65% of the read tokens. The brief already says to outline at
  depth 1 first; the variance between runs suggests a stronger signal may be
  needed, for example an outline that warns when a deep request returns many
  entries. Not changed yet.
- **Edit cost per card fell** slightly: 520 tokens per card against 698 in
  run 1.

All 16 workspaces were removed after checking.
