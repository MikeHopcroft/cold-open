# Move and insert cards: results

A fresh GPT-6.1-Sol agent, given only the [agent brief](../../agent-brief.md)
and the requests, ran the cards for scenario step 7 and the reworded H14.
Its notes are in [notes.md](notes.md); transcripts are `<card>.md`.

| Card | Result | Calls | Tokens |
| --- | --- | ---: | ---: |
| H4 | PASS: `move` with `through` to the start of Act II | 7 | 1,471 |
| H5 | PASS: `insert` with a label, then `move` the beat into `@label/beats`, in one edit | 7 | 1,379 |
| H14 | PASS: refused; `remove` is unsupported, nothing changed | 3 | 606 |

Checked with [check-edits.ts](../../check-edits.ts); H5's check takes the
new scene's slug and text from the result, since they are the agent's
choice. The workspaces were then removed.

## Observations

- **Labels worked as intended.** H5 inserted the scene with a label and
  moved the beat into it in the same edit; the agent noted that the label
  avoided guessing the new node's address.
- **Discovery took most of the calls.** H4 searched separately for I.9, I.10,
  and Act II, then outlined and read before the one `move`. One outline of
  `script/acts` at depth 2 would have supplied every address.
- **Both edits re-checked with a small outline** afterwards, which the result
  already made unnecessary; it was cheap (two entries).
