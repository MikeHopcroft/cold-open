# Brief rerun: results

After [regression run 1](../2026-12-18-regression-1/results.md), the
[agent brief](../../agent-brief.md) gained two sentences: search for the
shortest form of a word, and outline the narrowest address at depth 1 first.
A fresh GPT-6.1-Sol agent reran the three affected cards.

| Card | Run 1 | This run |
| --- | --- | --- |
| A1 | PASS; 1 call, 2,872 tokens | PASS; 2 calls, 930 tokens |
| D5 | FAIL (searched `muffins`); 1 call, 194 tokens | PASS; 3 calls, 1,901 tokens |
| H15 | PASS; 2 calls, 2,991 tokens | PASS; 2 calls, 871 tokens |

Answers were checked with the regression keys and
[check-edits.ts](../../check-edits.ts); the H15 workspace was then removed.

## Observations

- **Both sentences worked.** D5 searched `muffin` and found all three scenes;
  A1 and H15 outlined narrowly and cost about a third as much.
- **D5 now spends tokens copying addresses.** Search returns field
  addresses (`.../scenes/iii-3-.../text`), and the brief says to copy node
  addresses rather than construct them, so the agent outlined two acts
  (1,700 tokens) to copy scene addresses instead of dropping `/text`. Either
  the brief could say that a field's node is its address without the last
  segment, or search groups could include the owning node's address. Not
  changed yet.
