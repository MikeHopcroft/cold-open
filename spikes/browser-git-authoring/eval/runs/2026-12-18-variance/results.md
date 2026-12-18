# Variance run: read cards three times

After [regression run 2](../2026-12-18-regression-2/results.md), where A4 and
F1 doubled the read cost, the [agent brief](../../agent-brief.md) gained two
sentences: use `search` with `summary=true` for "how many" questions, and
`childCount` already counts children, so outlines rarely need to go deeper.
Three fresh GPT-6.1-Sol agents then ran the 20 read cards independently
(`run-1`, `run-2`, `run-3`), to measure cost by median rather than one run.

## Outcome

**60 of 60 answers correct** (`check-regression.ts --read-only` on each run).

| | Run totals | Total of card medians |
| --- | --- | --- |
| Regression runs 1 and 2 | 14,842 and 32,998 | 33,381 (median of two) |
| This run | 16,921, 28,730, and 39,300 | 26,638 |

[run-stats.ts](../../run-stats.ts) gives every card; the notable ones:

| Card | Before (runs 1, 2) | Median now | Range now |
| --- | --- | --- | --- |
| A1 | 2,872 / 2,999 | 323 | 321-324 |
| F1 | 1,185 / 7,125 | 1,186 | 1,186-2,374 |
| A4 | 2,247 / 14,539 | 13,929 | 2,248-16,177 |
| A10 | 2,248 / 2,247 | 2,247 | 2,246-13,929 |
| D4 | 118 / 119 | 2,108 | 1,789-2,301 |

## Observations

- **Fixed: A1 and F1.** All three agents outlined `/` and `script/acts` at
  depth 1 for A1 (a ninth of the earlier cost), and used `summary=true` for
  F1.
- **Not fixed: deep outlines for beat and length questions.** For A4 ("most
  beats"), two of three agents outlined `script/acts` at depth 3, listing all
  137 beats with their text (13,930 tokens), although depth 2 gives each
  scene's `childCount`. One then repeated the call at depth 2; both noted
  afterwards that depth 3 was unnecessary. A10 did the same in one run. The
  brief's general advice does not stop an agent from wanting to see the beats
  a question names. These two cards account for the spread between run
  totals (16,921 to 39,300).
- **D4 got costlier, for a good reason.** Following "search for the shortest
  form", agents searched `christen` (matching "christened" and "christening")
  and listed every match, about 2,000 tokens; earlier runs searched the full
  word for about 120. Answers stayed correct. `limit=1` would suffice for a
  "first" question, since results are in narrative order.

## Next

Deep outlines are now the one large, recurring cost, and a sentence in the
brief has not removed it. Deferred: leaving text out of deep entries is not
safe in general, because a text field is not necessarily longer than the
others. Two directions remain open (see [api.md](../../../api.md#open-questions)):
a heuristic based on length, or notes in the type guide that the author or
an agent can write to say what an outline of that type should include.
