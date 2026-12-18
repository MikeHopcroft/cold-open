# Annotation cards: results

A fresh GPT-6.1-Sol agent, given only the [agent brief](../../agent-brief.md)
and the requests, ran the four annotation cards added to the
[regression set](../../regression.md). Its notes are in [notes.md](notes.md);
transcripts are `<card>.md`.

| Card | Result | Calls | Tokens |
| --- | --- | ---: | ---: |
| H2 | PASS: lines 1-33 of I.5 | 3 | 835 |
| H17 | PASS: Lane's line, by quote | 2 | 283 |
| H18 | PASS: note kept attached (touched) through "polite" -> "proper" | 3 | 557 |
| H19 | PASS: whole I.3 title, then resolved | 3 | 321 |

Results were checked with [check-edits.ts](../../check-edits.ts), which
compares every file except annotations with the expected project and then
checks the one new annotation's target, range, body, `touched`, and
`resolved`. The workspaces were then removed.

## Observations

- **No errors or recovery.** Each card took the shortest path: locate,
  annotate (and edit or resolve), with the result confirming the outcome.
- **The `annotation` change kind did its job.** In H18 the agent read from
  the `replaceText` result that `annotations/check-tone` was `touched` and
  still covered line 12, and needed no further read.
- **H2 read the whole scene** (36 lines) to find the boundary, then
  annotated `lines=1-33`, excluding Gwendolen's final turn with its heading;
  the card accepts this.
- **H18 narrowed the replacement** with `lines=12-12` and `find=polite`,
  rather than quoting the line.
