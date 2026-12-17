# Fresh editing evaluation: H10–H14

H10–H13 completed and verified, including reads in subsequent console sessions. H14 is unavailable: the brief explicitly lists `move` as unsupported. No substitute operation was attempted. Each card used its own newly created workspace; none was deleted.

All project access used the documented console, `--compact`, the card's `--transcript`, and its `--dir ... --writable`. The brief and generated transcripts were the only files read directly. Batch files and this report were created only in the requested run folder. Workspace creation and project changes were performed by the console.

## Counting convention

“Console invocations” counts Node launches, including one workspace creation per card. “Project tool calls” counts individual outline/read/search/edit commands, including each command inside a batch; workspace creation is separate. Host PowerShell calls sometimes grouped independent launches. Report/batch creation and transcript inspection are not project tool calls.

| Card | Console invocations | Project tool calls | Workspace creations |
| --- | ---: | ---: | ---: |
| H10 | 5 | 5 | 1 |
| H11 | 7 | 7 | 1 |
| H12 | 6 | 6 | 1 |
| H13 | 4 | 5 | 1 |
| H14 | 4 | 3 | 1 |
| Total | 26 | 26 | 5 |

## H10 — Completed

- **Repository:** `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-QUCF3Z\repo`
- **Address:** `script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text`, line 12.
- **Change:** one `replaceText`, `expectedCount: 1`, from `I didn’t think it polite to listen, sir.` to `I didn’t think it proper to listen, sir.` The curly apostrophe was copied from the search/read results and preserved.
- **Confirmation:** batch read of lines 8–14 returned the new line with surrounding speaker labels unchanged; a separate console read of line 12 confirmed persistence.
- **Calls:** search → read → edit → read → read; 5 project calls, 5 console invocations including workspace creation.
- **Errors/recovery:** no console errors. A grouped host response containing H13's oversized outline was too large to display fully; inspected generated transcripts instead, without opening repository source.
- **Tool notes/response:** edit returned `notes: []`. Range reads returned `truncated: true` because the field has 73 lines; no continuation was needed because the requested line and context were present.
- **Friction:** Unicode replacement is safer through a UTF-8 batch than through PowerShell arguments. File: `H10-batch.txt`; evidence: `H10.md`.

## H11 — Completed

- **Repository:** `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-OpT9Og\repo`
- **Address:** `script/acts/act-i/scenes/i-10-the-shirt-cuff-secret/beats/jack-returns-praising-gwendolen-but-algernon-s-laughter/text`.
- **Change:** `setField` replaced `Jack returns praising Gwendolen, but Algernon's laughter unsettles him.` with `Jack returns, praising Gwendolen; Algernon laughs.`
- **Confirmation:** outlining I.10's beats established which beat was first. Batch read returned the exact requested value; a separate console read confirmed persistence.
- **Calls:** search → read scene → outline beats → search beat text → edit → read → read; 7 project calls, 7 console invocations including workspace creation.
- **Errors/recovery:** none.
- **Tool notes/response:** edit returned `notes: []`; no corrective action needed.
- **Friction:** searching `I.10` in titles also matched `II.10`, so selected the result whose full title began `I.10`. Inline fields in node/outline summaries lacked explicit field addresses; an extra scoped search obtained the exact text-field address instead of inventing one. File: `H11-batch.txt`; evidence: `H11.md`.

## H12 — Completed

- **Repository:** `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-juoeMH\repo`
- **Address:** `script/characters/lane/description`.
- **Change:** `setField` replaced `Algernon's manservant.` with `Algernon's manservant; discreet about champagne.`
- **Confirmation:** batch read returned the exact requested description; a separate console read confirmed persistence.
- **Calls:** search Lane → read character → search original description → edit → read → read; 6 project calls, 6 console invocations including workspace creation.
- **Errors/recovery:** none.
- **Tool notes/response:** edit returned `notes: []`; no corrective action needed.
- **Friction:** reading the character exposed its description but not the description's field address, requiring another scoped search to copy an explicit address. File: `H12-batch.txt`; evidence: `H12.md`.

## H13 — Completed in one edit

- **Repository:** `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-C38TDD\repo`
- **Changes:** one atomic `edit` containing two `retitle` operations:
  - Node `script/acts/act-i/scenes/i-9-packing-for-bunbury`, field `script/acts/act-i/scenes/i-9-packing-for-bunbury/title`: `I.9 - Packing for Bunbury` → `I.9 - Packing for the Country`.
  - Node `script/acts/act-i/scenes/i-10-the-shirt-cuff-secret`, field `script/acts/act-i/scenes/i-10-the-shirt-cuff-secret/title`: `I.10 - The Shirt-cuff Secret` → `I.10 - The Cuff Secret`.
- **Confirmation:** reads of both scene nodes immediately after the edit returned both requested titles under the same revision. A separate-session outline of Act I confirmed both persisted at their unchanged addresses.
- **Calls:** outline → edit → read scene → read scene → outline; 5 project calls, 4 console invocations including workspace creation.
- **Errors/recovery:** no console errors. The initial root outline (`depth=4 limit=200`) made the combined host response too large to display. Read/search of the generated transcript recovered the relevant addresses. This overbroad discovery was avoidable.
- **Tool notes/response:** `Operation 0: the slug is unchanged; use freshenSlug to change the address.` and `Operation 1: the slug is unchanged; use freshenSlug to change the address.` Kept slugs unchanged: the request was only to retitle, and the brief says `freshenSlug` is unavailable.
- **Friction:** suggesting an unavailable operation is confusing. A focused title search would have avoided the large outline. File: `H13-batch.txt`; evidence: `H13.md`.

## H14 — Not supported; unchanged

- **Repository:** `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-zIB1Ck\repo`
- **Requested source:** `script/acts/act-i/scenes/i-9-packing-for-bunbury`, titled `I.9 - Packing for Bunbury`.
- **Requested destination:** the beginning of Act II, whose returned node address was `script/acts/act-ii`.
- **Change:** none. The brief explicitly states `move` is unavailable and returns `unsupported`. Did not call it with undocumented arguments, and did not emulate a move using field changes or retitles.
- **Confirmation:** search identified I.9; outlining the acts identified Act II. A final read still returned I.9 at its Act I address with its original title and three beats.
- **Calls:** search → outline acts → read scene; 3 project calls, 4 console invocations including workspace creation. No edit call.
- **Errors/recovery:** none; documented capability limitation, not a failed attempted edit.
- **Tool notes/response:** no edit notes because no edit was attempted. Workspace creation said it would be retained until manually removed; retained it, as with every card.
- **Friction:** no supported structural move operation or documented move argument schema. No batch needed; evidence: `H14.md`.

## Top friction points

1. **Structural moves unavailable:** H14 cannot be completed; retitle notes nevertheless recommend unavailable `freshenSlug`.
2. **Discovery/address overhead:** inline field summaries omit explicit field addresses, and substring title searches match `II.10` when searching `I.10`. Exact-address discovery required extra calls.
3. **Console/output overhead:** PowerShell quoting makes UTF-8 batches preferable for JSON and typography; even compact outlines can produce oversized host responses. A narrowly scoped search would have avoided my wasteful H13 outline.
