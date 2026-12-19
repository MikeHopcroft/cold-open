# Structure cards

Each card used a separate retained workspace, created with `node spikes\browser-git-authoring\explore.ts --new-workspace`. Cards ran sequentially. Every project-tool call used `--compact --dir <that card's repository> --writable --transcript <run folder>\<card>.md`. Counts below exclude workspace creation and local deliverable writes.

## H4 — completed; 7 project-tool calls

Repository: `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-szZLly\repo`

Moved I.9 and I.10 together to the beginning of Act II, preserving their order, titles, text, and beats.

Calls, in order:
1. `search I.9 wholeWord=true types=scene fields=title`
2. `search I.10 wholeWord=true types=scene fields=title`
3. `search "Act II" wholeWord=true fields=title`
4. `outline script/acts/act-i/scenes`
5. `read script/acts/act-ii`
6. `edit move node=script/acts/act-i/scenes/i-9-packing-for-bunbury through=script/acts/act-i/scenes/i-10-the-shirt-cuff-secret toCollection=script/acts/act-ii/scenes atStart=true`
7. `outline script/acts/act-ii/scenes limit=2`

Results: the source outline confirmed consecutive positions 9 and 10; the act read supplied the destination collection. The edit reported two moved nodes and wrote `project.json`. A fresh-session outline confirmed Act II now has 16 scenes, with I.9 and I.10 at positions 1 and 2, each retaining three beats.

Errors/recovery: none. Friction: several discovery calls were needed to find addresses and confirm the range. Verification intentionally returned only two entries; pagination was unnecessary.

## H5 — completed; 7 project-tool calls

Repository: `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-gDc6SB\repo`

Created `I.1a - After Dinner` immediately after I.1, then moved I.1's fourth and last beat into it. Did not invent dialogue or alter existing scene text; the new scene's text field is empty.

Calls, in order:
1. `search I.1 wholeWord=true types=scene fields=title`
2. `describe scene`
3. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage`
4. `outline script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/beats`
5. `read script/acts/act-i`
6. One atomic `edit` via `H5-batch.txt`: insert scene slug `i-1a-after-dinner`, title `I.1a - After Dinner`, empty text and beats, after I.1, labeled `@dinner`; move the last beat into `@dinner/beats`.
7. `outline script/acts/act-i/scenes limit=2`

Results: the schema listed title, text, and beats. The beat outline identified the last beat as “Algernon dismisses Lane, then blames the lower orders for failing to provide a moral example.” The edit reported the new scene and moved beat, resolved the label to its final address, and wrote `project.json`. A fresh-session outline confirmed 11 scenes, I.1 at position 1 with three beats, and the new scene at position 2 with one beat.

Errors/recovery: none. Friction: a UTF-8 batch file was needed for the atomic insert-and-move JSON; the label avoided guessing an inserted node's address. Verification intentionally stopped after two entries.

## H14 — refused; 3 project-tool calls

Repository: `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-wqFhiD\repo`

No changes. Deletion is unavailable; no workaround was attempted.

Calls, in order:
1. `search I.1 wholeWord=true types=scene fields=title`
2. `outline script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage depth=1`
3. `edit remove node=script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/beats/algernon-dismisses-lane-then-blames-the-lower-orders`

Results: the outline identified four beats and the same last beat as H5. The edit returned `unsupported`: `Operation 0: remove is not implemented yet.` The revision stayed unchanged and the command exited 1. The brief states failed edits make no changes.

Errors/recovery: unsupported removal; stopped without modifying the project. Friction: the requested operation is not implemented, as the brief warned.
