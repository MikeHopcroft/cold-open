# Run notes

All console invocations used `node spikes\browser-git-authoring\explore.ts --compact --transcript C:\git\cold-open\spikes\browser-git-authoring\eval\runs\2026-12-18-brief-rerun\<card>.md` from the repository root. Ordered suffixes below complete those commands.

## A1
- Calls, in order:
  1. `outline /`
  2. `outline script`
- Project-tool calls: 2 (2 console invocations).
- Result: acts in narrative order have 10, 14, and 7 scenes.
- Errors/recovery: none.
- Friction: root outline exposed the script; the second outline exposed act scene counts alongside character summaries.

## D5
- Calls, in order:
  1. `search muffin caseSensitive=false summary=true limit=200`
  2. `outline script/acts/act-ii`
  3. `outline script/acts/act-iii`
- Project-tool calls: 3 (3 console invocations).
- Result: exhaustive search returned six field groups, 21 matches, and no truncation. Three scenes have text or beat-text matches. Outlines supplied exact scene-node addresses for the answer.
- Errors/recovery: none.
- Friction: search supplied field addresses, so two outlines were used to copy scene addresses exactly.

## H15
- Calls, in order:
  1. `--new-workspace`
  2. `--dir C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-9Enw9Z\repo --writable outline script/acts/act-i`
  3. `--dir C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-9Enw9Z\repo --writable edit retitle node=script/acts/act-i/scenes/i-10-the-shirt-cuff-secret "title=I.10 - A Secret Written on a Cuff"`
- Project-tool calls: 2 (3 console invocations including workspace creation).
- Result: position 10 was the last scene. Edit reported the exact requested title and `project.json` written; its address stayed unchanged. Verification used the returned change, as directed by the brief. Workspace retained.
- Errors/recovery: none.
- Friction: none. Workspace creation selected its repository location automatically.
