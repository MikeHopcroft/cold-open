# Fresh-agent run: read tools, 2026-12-17

**Agents:** two sub-agents on GPT-6.1-Sol with no design context, given only
the [agent brief](../../agent-brief.md), their cards, and the console. One
worked cards A–C, the other D–G. **Tools:** the improved read tools, after
the [rerun](../2026-12-17-rerun/results.md). Answers are in
[answers-A-C.md](answers-A-C.md) and [answers-D-G.md](answers-D-G.md);
transcripts are the per-card files.

**Totals:** all 48 cards answered; 88 transcribed tool calls and 68,880 output
tokens. D1 alone took 23,530 tokens across 8 calls, starting with a
180-entry outline. Excluding D1: 80 calls and 45,350 tokens. The agents also
made several console attempts that failed before reaching a tool, which
transcripts do not record.

The [baseline](../2026-12-17-baseline/results.md) used the earlier tools, so
totals are not directly comparable; per-card behavior is.

## Answer quality

Answers checked against the baseline agree on every factual card. Notable:

- **Speaker headings were discovered unaided.** D1, D2, and B1 searched
  uppercase cues such as `CECILY.` after reading scene text. D1 went further
  than the baseline, noting Cecily's silent presence in III.4 and III.5. The
  brief does not need this convention.
- **New features were used well.** `summary`, `types`, and `fields` answered
  B3, B6, B7, B9, D5, and F4 in one call each; outline `fields` answered A3
  and A7 in one call; line-break matching answered F7 at once; error hints
  made G2 and G3 straightforward.
- **Interpretation differed on E2:** lines 1–24 (excluding Gwendolen's final
  objection) versus the baseline's 1–33. The card is ambiguous.

## Findings

| # | Finding | Cards | Kind |
| --- | --- | --- | --- |
| 1 | `truncated: true` on a final page, or on an explicit line range, with no `next`. Agents read "truncated" as "more to fetch". | C3, G2, G4 | API |
| 2 | Quoted multiword and empty arguments fail in one-off console commands: PowerShell passes them correctly, but the console re-joins and re-splits arguments, and PowerShell 5.1 drops empty-string arguments. | A1, B1, E1, E3, D6 | Console |
| 3 | Batch files in Windows' default encoding corrupt curly quotes. | E1 | Console |
| 4 | Case-sensitive substring search misses writer wording and matches inside words (`lose` in `close`). | B1, C6 | API |
| 5 | Search excerpts stop at the line start, so a sentence beginning on the previous line needs a `read`. | B2 | API, minor |
| 6 | Cursors and revisions differ between console runs because each run is a new session; agents found this confusing in a read-only task. | G4, A–C notes | Console, brief |
| 7 | `wrong_kind` from `outline` on a text field does not suggest the owning node. | G1 | API, minor |
| 8 | Aggregates (totals, maximums) and appearance questions need local work or many calls. | A9, A10, D1, D2 | Acceptable for now |

## Proposals

**Status:** all six were implemented after this run; see the README's stage 3
progress.

1. Make `truncated` mean exactly "more is available after this page", so it
   is true if and only if `next` is present. `returned` and `total` still
   describe partial results, and line reads report their `from`/`to`.
2. Fix the console: use command-line arguments as already tokenized, accept
   `/` for the root address, read batch files as UTF-8 and reject ones that
   decode with replacement characters, and record failed commands in the
   transcript.
3. Add `caseSensitive` (default true) and `wholeWord` (default false) options
   to `search`.
4. Let search excerpts extend to the previous and next lines, still capped by
   length.
5. Add the owning node's address to `wrong_kind` from `outline`.
6. Brief: say that revisions and cursors belong to one session, and give a
   Windows-safe console example.
