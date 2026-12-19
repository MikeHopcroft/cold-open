# Agent loop, read cards three times: results

The 20 read cards ran three times through the [agent loop](../../../agent/loop.ts)
and [runner](../../run-agent.ts) against the `gpt-6.1-sol` deployment, four
at a time, to get a cost baseline on the real model before stage 4. Each
run's summary is in `run-<n>/summary.md`.

## Outcome

**60 of 60 answers correct**, with no throttling or content-filter blocks.

| Run | Elapsed | Model input (cached) | Output | Limiter waits |
| --- | --- | --- | --- | --- |
| 1 | 39 s | 128,718 (61%) | 2,363 | 0 s |
| 2 | 43 s | 127,027 (92%) | 2,351 | 8 s |
| 3 | 35 s | 127,492 (96%) | 2,415 | 11 s |

By [run-stats.ts](../../run-stats.ts), the total of per-card median tool
output is **18,027 tokens**, against 26,638 for three console sub-agents
with the same brief ([variance run](../2026-12-18-variance/results.md)).

## Observations

- **Costs are nearly deterministic.** Fourteen of the 20 cards cost exactly
  the same in all three runs; the widest range was D4 (118 to 1,398), where
  one run searched the full word "christening" and two the shorter
  "christen".
- **No deep outlines.** A4 and A10 outlined `script/acts` at depth 2 every
  time (2,370 tokens), where sub-agents sometimes went to depth 3 (about 14k).
  The deep-outline cost seen with sub-agents may be a habit of that harness
  rather than of the model with these tool definitions.
- **Prompt caching does most of the work.** Each run resends history at
  every step (`store: false`), yet up to 96% of input was cached once the
  shared prefix (instructions and tool definitions) was warm.
- **About 2,100 input tokens per model call**, of which roughly 1,600 are the
  fixed instructions and tool definitions.
