# Slug cards

Each card used a new retained disposable workspace. Every project-tool invocation used `--compact --dir <repository> --writable --transcript <run folder>\<card>.md`. Workspace creation is not counted as a project-tool call.

## H20

- Repository: `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-xttUVE\repo`.
- Changed I.9's title from `I.9 - Packing for Bunbury` to `I.9 - Off to the Country`; changed its slug to `i-9-off-to-the-country`.
- Calls in order: workspace creation; `search I.9 wholeWord=true types=scene fields=title`; one `edit` containing `retitle`, then `freshenSlug`, both targeting `script/acts/act-i/scenes/i-9-packing-for-bunbury`.
- Project-tool calls: **2** (one search, one edit).
- Search returned exactly one match, without truncation. Edit reported the new title and address and a write to `project.json`. Notes explained that retitle alone preserves the address, while freshenSlug changes descendant addresses without moving files.
- Errors/recovery: none. Friction: multi-operation editing required a UTF-8 JSON batch file. No post-edit read was needed because the result explicitly reported both changes.

## H21

- Repository: `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-BrVZ0Y\repo`.
- Exchanged `i-9-packing-for-bunbury` and `i-10-the-shirt-cuff-secret` between their existing scene nodes; did not retitle or reorder them.
- Calls in order: workspace creation; `search I.9 wholeWord=true types=scene fields=title`; `search I.10 wholeWord=true types=scene fields=title`; one atomic `edit` with two `setSlug` operations assigning each node the other's original slug.
- Project-tool calls: **3** (two searches, one edit).
- Searches each returned exactly one match, without truncation: `I.9 - Packing for Bunbury` and `I.10 - The Shirt-cuff Secret`. Edit reported both stable IDs changing to the exchanged addresses, only slug changes, and a write to `project.json`. Notes explained that descendants follow their nodes and no files move.
- Errors/recovery: none. Friction: the swap needed one atomic edit to satisfy final sibling uniqueness; no temporary slug was necessary. `H21-batch.txt` initially held the two searches and was replaced with the edit after their results supplied the addresses; the transcript retains all three calls.
