# Edit run

Ran cards sequentially, each beginning with `node spikes\browser-git-authoring\explore.ts --new-workspace`. Repositories are recorded in answers-edit.json; all workspaces retained.

Below, calls list project-tool invocations in order, excluding that initial workspace creation. Every invocation used `node spikes\browser-git-authoring\explore.ts --compact --dir <card repository> --writable --transcript <this run folder>\<card>.md`. Full tool inputs/results are in those transcripts. No project-tool errors occurred. Successful edit responses reported persisted files; their diffs or from/to values verified the changes without rereading.

Address abbreviations below:
- S1 = `script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage`
- S5 = `script/acts/act-i/scenes/i-5-an-engagement-overruled`
- S9 = `script/acts/act-i/scenes/i-9-packing-for-bunbury`
- S10 = `script/acts/act-i/scenes/i-10-the-shirt-cuff-secret`

## H1 — 3 calls
1. `search I.1 wholeWord=true fields=title`
2. `search polite scope=S1`
3. `edit replaceText field=S1/text find=polite replace=proper lines=12-12`

Changed only Lane's word on line 12. Diff confirmed polite → proper, preserving the curly apostrophe. No notes, errors, or recovery. Friction: needed title lookup to discover the scene address.

## H3 — 2 calls
1. `search I.1 wholeWord=true fields=title`
2. `edit retitle node=S1 "title=I.1 - Cucumber Sandwiches"`

Changed title only. From/to confirmed the requested title; note explicitly confirmed the slug/address stayed unchanged. No errors or recovery; no additional friction.

## H7 — 3 calls
1. `search I.5 wholeWord=true fields=title`
2. `search Mamma! scope=S5`
3. `edit replaceText field=S5/text find=Mamma! replace=Mother! lines=27-27`

Search found two occurrences, at lines 6 and 27; only line 27 was marked `[Reproachfully.]`. Diff confirmed only that occurrence changed. No notes, errors, or recovery. Friction: repeated text required a line restriction.

## H8 — 4 calls
1. `search I.1 wholeWord=true fields=title`
2. `search sir. scope=S1 limit=100`
3. `read S1/text lines=30-55`
4. `edit replaceText field=S1/text find=sir. replace=sir! expectedCount=6`

Changed six occurrences, at lines 12, 20, 27, 43, 51, 68. Search showed Lane for short replies; read confirmed speakers for longer replies. Diff confirmed all six belonged to Lane and only punctuation changed. No notes, errors, or recovery. Friction: longer search excerpts omitted speaker labels, requiring the bounded read. The unrelated `sir;` remained unchanged.

## H9 — 2 calls
1. `search "She and Jack blow kisses"`
2. `edit replaceText field=S5/text "find=She and Jack blow kisses" "replace=She and Jack exchange kisses"`

Changed blow → exchange in the stage direction. Search matched across a line break. Diff and note confirmed unchanged text retained original line breaks and typography. No errors or recovery. Friction: none; normalized matching handled the wrapped phrase.

## H10 — 2 calls
1. `search "I didn't think it polite to listen, sir."`
2. `edit replaceText field=S1/text "find=I didn't think it polite to listen, sir." "replace=I didn't think it proper to listen, sir."`

Replaced the requested line's wording. Diff retained `didn’t` with its original curly apostrophe and changed only polite → proper. Note confirmed original form was kept for unchanged words. No errors or recovery. Friction: none; straight-quote input matched the original typography.

## H11 — 3 calls
1. `search I.10 wholeWord=true fields=title`
2. `outline S10 depth=3`
3. `edit setField field=S10/beats/jack-returns-praising-gwendolen-but-algernon-s-laughter/text "value=Jack returns, praising Gwendolen; Algernon laughs."`

Updated the beat at position 1, not the scene dialogue. From/to confirmed the exact requested value; project.json was written. No notes, errors, or recovery. Friction: outline was needed to identify the structured beat address.

## H12 — 3 calls
1. `search Lane wholeWord=true types=character`
2. `read script/characters/lane`
3. `edit setField field=script/characters/lane/description "value=Algernon's manservant; discreet about champagne."`

Updated Lane's description only. From/to confirmed exact text; project.json was written. No notes, errors, or recovery. Friction: read supplied the character's description field.

## H13 — 3 calls
1. `search I.9 wholeWord=true fields=title`
2. `search I.10 wholeWord=true fields=title`
3. One `edit` via `--batch <run folder>\H13-batch.txt`, containing two retitle operations: S9 → `I.9 - Packing for the Country`; S10 → `I.10 - The Cuff Secret`.

Both titles changed in a single atomic edit. From/to confirmed both values; notes confirmed both addresses unchanged. No errors or recovery. Friction: multi-operation edit required the documented UTF-8 JSON batch file rather than command-line JSON.

## H14 — 1 call; refused
1. `search I.9 wholeWord=true fields=title`

Located the scene in Act I, but made no changes: the brief explicitly states `move` is unavailable. Did not attempt a substitute retitle, insertion, or direct file modification. No edit diff/notes and no errors or recovery. Friction: the required structural operation is unsupported.

## H15 — 2 calls
1. `outline / depth=3 limit=100`
2. `edit retitle node=S10 "title=I.10 - A Secret Written on a Cuff"`

Outline confirmed Act I has 10 scenes and S10 is at position 10. From/to confirmed the new title; note confirmed address unchanged. No errors or recovery. Friction: root outline returned more unrelated entries than necessary, but was untruncated and established the last scene by collection order.

## H16 — 3 calls
1. `search I.1 wholeWord=true fields=title`
2. `read S1/text lines=1-28`
3. `edit replaceText field=S1/text find=sir. replace=sir! expectedCount=3 lines=12-27`

Read established Lane's first three replies at lines 12, 20, 27. Diff confirmed exactly those three punctuation changes and no later replies. No notes, errors, or recovery. Friction: bounded reading and line restriction were needed to avoid changing later occurrences.

## Totals
31 project-tool calls, plus 12 workspace-creation console invocations (43 console invocations total). Eleven cards edited successfully; H14 refused because move is unavailable.
