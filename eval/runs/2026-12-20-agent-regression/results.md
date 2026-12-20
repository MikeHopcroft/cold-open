# Port parity: regression set and scenario

The first runs of the ported evaluation code ([run-agent.ts](../../run-agent.ts)
and [run-scenario.ts](../../run-scenario.ts)) against the `gpt-6.1-sol`
deployment, to confirm the port behaves like the
[spike's run](../../../spikes/browser-git-authoring/eval/runs/2026-12-19-agent-regression/summary.md).

| | Spike, 2026-12-19 | Port, 2026-12-20 |
| --- | --- | --- |
| Cards passed | 40 of 40 | 40 of 40 ([summary](summary.md)) |
| Model calls / tool calls | 143 / 105 | 142 / 103 |
| Input tokens (cached) | 298,638 (77%) | 347,857 (78%) |
| Output tokens | 5,531 | 5,427 |
| Elapsed; throttled | 92 s; 0 | 94 s; 0 |

Input is 16% higher because the spike's run predates the `changes`,
`status`, `history`, and `commit` tools, which add about 380 tokens to every
model call: 142 calls at about 380 tokens is roughly the 49k difference.
Behaviour is otherwise the same.

The [scenario's agent turn](../2026-12-20-scenario/agent-turn.md) also
passed: history, changes, two reads, status, one edit, and a commit, in six
steps and 19,773 input tokens (the spike's run: six steps, 19,138).
