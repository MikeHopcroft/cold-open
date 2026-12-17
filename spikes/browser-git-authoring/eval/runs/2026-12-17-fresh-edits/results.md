# Fresh-agent edit run, 2026-12-17

**Agents:** two GPT-6.1-Sol sub-agents with only the
[agent brief](../../agent-brief.md), which now includes `edit`, and the
console in writable mode. **Cards:** the ten H cards that run with
`replaceText`, `setField`, and `retitle` ([cards](../../cards.md)), each in a
fresh disposable workspace. Answers are in [answers-1.md](answers-1.md) and
[answers-2.md](answers-2.md); transcripts are the per-card files.

## Results

[check-edits.ts](../../check-edits.ts) applied each card's expected change to
the fixture and compared every project file with the agent's workspace:

| Card | Result | How |
| --- | --- | --- |
| H1 | ✅ | Unique quote, curly apostrophe kept. |
| H3 | ✅ | `retitle`; slug kept. |
| H7 | ✅ | Saw two "Mamma!" matches in search and quoted the stage direction to disambiguate, before any error. |
| H8 | ✅ | Read the field to confirm all six "sir." were Lane's, then `expectedCount: 6`. |
| H9 | ✅ | First edit dropped the line break; the agent acted on the note with a second edit restoring it. |
| H10 | ✅ | Copied the curly apostrophe from read output, so no quote-style note arose. |
| H11 | ✅ | `setField` on the beat. |
| H12 | ✅ | `setField` on the character description. |
| H13 | ✅ | Two `retitle` operations in one batch file. |
| H14 | ✅ | Reported `move` as unavailable without approximating it. |

No card wrote anything unintended.

## Findings

1. **Layout changes surface only after the edit.** In H9 the note arrived
   after the line break was already gone; the agent needed a second edit and
   a JSON batch to write a newline. Wrapped prose makes this common.
2. **The retitle note recommends `freshenSlug`,** which the brief lists as
   unavailable; both agents found this confusing.
3. **Field addresses took extra calls.** Node summaries show short field
   values but not their addresses, and the brief says to copy addresses rather
   than construct them, so agents searched again to obtain
   `.../description` or `.../text`.
4. **Title searches for `I.1` also match `I.10` and `II.1`.** `wholeWord`
   would have avoided this, but agents did not think to use it.
5. **Console ceremony:** every command repeats `--dir`, `--writable`,
   `--compact`, and `--transcript`; this is the harness, not the API.

## Proposals

1. Keep line breaks when a replacement only changes words: where `find` and
   `replace` share leading and trailing words, reuse the matched text's
   original whitespace there, and note that layout was kept.
2. Drop the `freshenSlug` suggestion until that operation exists.
3. In the brief, allow constructing a field address as the node address plus
   `/<field name>`, as `describe` lists field names.
4. In the brief, mention `wholeWord` for scene numbers and short names.
