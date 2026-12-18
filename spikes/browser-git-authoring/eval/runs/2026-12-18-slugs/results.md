# Slug cards: results

A fresh GPT-6.1-Sol agent, given only the [agent brief](../../agent-brief.md)
and the requests, ran the two cards for scenario steps 5 and 6. Its notes are
in [notes.md](notes.md); transcripts are `<card>.md`.

| Card | Result | Calls | Tokens |
| --- | --- | ---: | ---: |
| H20 | PASS: `retitle` then `freshenSlug` in one edit | 2 | 331 |
| H21 | PASS: two `setSlug` operations swapping I.9 and I.10 in one edit | 3 | 464 |

Checked with [check-edits.ts](../../check-edits.ts); the workspaces were then
removed.

## Observations

- **Both steps were planned from the brief alone, in one edit each.** H20
  used the new title in the same batch, as `freshenSlug` allows; H21 relied
  on the final-state check and needed no temporary slug.
- **The result was enough to confirm the change.** No card read again after
  editing: the `slugChanged` changes and notes gave the new addresses.
- **The only friction was the console:** several operations in one edit need
  a UTF-8 batch file, because Windows PowerShell strips quotes from JSON on
  the command line.
