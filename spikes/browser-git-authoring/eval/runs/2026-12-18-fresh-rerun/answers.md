# Fresh evaluation results

Cards ran sequentially: A11, H8, H9, H10, H15. Each H card used a newly created workspace, retained afterward. No batch files were needed. All commands succeeded; no errors or recovery steps.

## Command conventions and counts

Each console launch used `node spikes\browser-git-authoring\explore.ts` from `C:\git\cold-open`.

Every project-tool call used `--compact --transcript C:\git\cold-open\spikes\browser-git-authoring\eval\runs\2026-12-18-fresh-rerun\<card>.md`. Every H-card project-tool call additionally used `--dir <Repository path below> --writable`, including reads/searches.

The sequences below give the remaining arguments, in execution order. Each numbered item was a separate console launch. Workspace creation is counted as a console launch, not a project-tool call.

| Card | outline | read | search | edit | describe | more | Total project-tool calls | Console launches |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A11 | 1 | 0 | 1 | 0 | 0 | 0 | 2 | 2 |
| H8 | 0 | 1 | 2 | 1 | 0 | 0 | 4 | 5 |
| H9 | 0 | 0 | 2 | 1 | 0 | 0 | 3 | 4 |
| H10 | 0 | 0 | 1 | 1 | 0 | 0 | 2 | 3 |
| H15 | 1 | 0 | 1 | 1 | 0 | 0 | 3 | 4 |
| Total | 2 | 1 | 7 | 4 | 0 | 0 | 14 | 18 |

## A11 — third scene of Act II

Answer: **II.3 - A Card from Ernest Worthing**. The outline explicitly identified this scene as position 3.

Read-only project: `C:\git\cold-open\spikes\browser-git-authoring\fixture` (reported by the console; no direct fixture access).

Sequence:
1. `search "Act II" fields=title wholeWord=true`
2. `outline script/acts/act-ii depth=2`

Notes/diff: Not applicable; read only.

Friction: Depth 2 returned beats as well as scenes, producing 50 of 74 entries and a continuation cursor. The required position-3 scene was already present, so no continuation was necessary. Depth 1 would have been less costly.

## H8 — Lane's punctuation in I.1

Changed all six `sir.` occurrences in Lane's I.1 dialogue to `sir!`, at original lines 12, 20, 27, 43, 51, and 68.

Repository: `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-rp9sv8\repo`

Sequence:
1. `--new-workspace`
2. `search I.1 fields=title wholeWord=true`
3. `search "sir." scope=script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage fields=text limit=100`
4. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text lines=34-56`
5. `edit replaceText field=script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text find=sir. replace=sir! expectedCount=6`

Notes/diff: Empty notes. Six diff hunks showed only period-to-exclamation changes, all under LANE. One text file written; none deleted.

Friction: Two search excerpts lacked the speaker label, requiring a targeted read to establish attribution. The range read was marked truncated because it covered only part of the text; the requested evidence was present.

## H9 — I.5 stage direction

Changed `She and Jack blow kisses` to `She and Jack exchange kisses`.

Repository: `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-4lVhM8\repo`

Sequence:
1. `--new-workspace`
2. `search I.5 fields=title wholeWord=true`
3. `search "She and Jack blow kisses" scope=script/acts/act-i/scenes/i-5-an-engagement-overruled fields=text`
4. `edit replaceText field=script/acts/act-i/scenes/i-5-an-engagement-overruled/text "find=She and Jack blow kisses" "replace=She and Jack exchange kisses"`

Notes/diff: Search matched across the newline between `Jack` and `blow`. Diff changed only `blow` to `exchange`, keeping that newline, surrounding direction, and curly apostrophe in `Bracknell’s`. Notes explicitly confirmed unchanged words retained original quotes, spacing, or line breaks. One text file written; none deleted.

Friction: None beyond locating the scene and phrase; normalized whitespace handled the wrapped phrase without a batch file.

## H10 — Lane's word choice with original typography

Changed Lane's line to `I didn’t think it proper to listen, sir.` The curly apostrophe was preserved.

Repository: `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-3hZ65n\repo`

Sequence:
1. `--new-workspace`
2. `search "I didn't think it polite to listen, sir." types=scene fields=text`
3. `edit replaceText field=script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text "find=I didn't think it polite to listen, sir." "replace=I didn't think it proper to listen, sir."`

Notes/diff: Search returned one match with LANE attribution. Diff and changed-word detail showed only `polite` becoming `proper`; `didn’t` remained curly despite straight apostrophes in the command. Notes confirmed original formatting of unchanged words was kept. One text file written; none deleted.

Friction: None; straight-apostrophe input matched and preserved the original typography.

## H15 — last scene of Act I

Retitled the scene at position 10 from `I.10 - The Shirt-cuff Secret` to `I.10 - A Secret Written on a Cuff`.

Repository: `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-0kmlq5\repo`

Sequence:
1. `--new-workspace`
2. `search "Act I" fields=title wholeWord=true`
3. `outline script/acts/act-i depth=1`
4. `edit retitle node=script/acts/act-i/scenes/i-10-the-shirt-cuff-secret "title=I.10 - A Secret Written on a Cuff"`

Notes/diff: The outline returned all 10 scenes, confirming the last position. Edit reported a title field change with exact old/new values. Notes explicitly said the node address/slug was unchanged. `project.json` written; none deleted.

Friction: None; depth 1 gave a complete scene list without beat-level noise.

## Verification

Successful edit responses supplied the persisted-file lists and exact diffs (or old/new title values). Those results verified each requested change without redundant follow-up reads, as the brief recommends. All four disposable workspaces were left in place.
