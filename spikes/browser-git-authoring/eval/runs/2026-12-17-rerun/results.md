# Rerun after read-tool changes, 2026-12-17

Reruns the [baseline](../2026-12-17-baseline/results.md) cards affected by
these changes, with the same expert agent:

- [Text matching](../../../api.md#text-matching): quote, dash, ellipsis, and
  whitespace equivalence.
- `search` filters (`types`, `fields`) and `summary` mode.
- `outline` entries show short inline texts whole and omit `$id` unless
  `ids` is true.
- `not_found` suggests existing names; `lines` on a node lists its text fields.

| Card | Baseline | Rerun | Change |
| --- | --- | --- | --- |
| A2 | 1 call, 1,356 tokens | 1 call, 988 | `$id` omitted: 27% fewer tokens. |
| A3 | 10 calls, 1,463 | 1 call, 596 | Descriptions appear in `outline`. |
| A4 | 1 call, 2,996 | 1 call, 2,111 | `$id` omitted: 30% fewer tokens. |
| A7 | 6 calls, 1,163 | 1 call, 499 | Beat texts appear in `outline`. |
| B6 | 1 call, 6,827 | 1 call, 432 | `types=scene fields=title`. |
| B7 | 2 calls, 3,759 | 1 call, 112 | `summary` gives 44 scene-text matches directly. |
| B9 | 1 call, 3,523 | 1 call, 967 | `types=beat summary=true`: 18 beats. |
| C1 | ✅ after a curly-quote retry | ✅ 1 call, 94 | Straight `didn't` matches `didn’t`. |
| D1 | 1 call, 7,134 | 1 call, 560 | `summary`: 15 scenes with counts. |
| F7 | ❌ | ✅ 1 call, 112 | Phrase across a line break matches. |
| G2 | Error without a fix | Error lists the text fields | |
| G3 | Error without a fix | Suggests `i-1-cucumber-sandwiches-and-marriage` first | |

Across these 12 cards, calls fell from 30 to 12 and output tokens from 28,790
to 6,717. D1 and D2 still rely on knowing the speaker-heading convention; the
fresh-agent run will show whether that needs to be in the brief.
