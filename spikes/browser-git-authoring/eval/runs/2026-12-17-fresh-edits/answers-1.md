# Fresh editing evaluation

Completed H1, H3, H7, H8, and H9 in five separately created, retained disposable workspaces. All project reads and edits used that card's `--dir`, `--writable`, `--compact`, and `--transcript` options. Only the brief and console outputs informed the edits.

Counts below distinguish project-tool operations (`search`, `read`, `edit`) from console launches, which also include workspace creation. A batch launch can contain multiple operations. No command failed.

| Card | Project-tool calls | Console launches, including workspace creation | PowerShell tool calls |
| --- | ---: | ---: | ---: |
| H1 | 3 | 4 | 3 |
| H3 | 4 | 5 | 4 |
| H7 | 3 | 4 | 3 |
| H8 | 4 | 5 | 4 |
| H9 | 6 | 6 | 5 |
| Total | 20 | 24 | 19 |

Additional agent-tool calls: one brief read, one H1 transcript read, one patch creating `H9-batch.txt`, one patch creating this report, and one report verification read. Parallel-dispatch wrappers are not counted. Workspace creation output supplied each Repository path below; it does not appear in the project-tool transcript.

## H1 — completed

- **Repository:** `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-N57Klk\repo`
- **Address:** `script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text`
- **Change:** one `replaceText`, `polite` → `proper`, with the default expected count of one. Line 12 became `I didn’t think it proper to listen, sir.`
- **Confirmation:** a separate console `read`, lines 10–13, returned `LANE.` at line 11 and the changed reply at line 12. This also checked persistence across sessions.
- **Calls:** workspace creation → search `polite` → edit → read. Three project-tool calls; four console launches.
- **Errors/recovery:** none.
- **Tool notes/response:** edit returned `notes: []`. The targeted read reported partial coverage of the 73-line field; the requested reply was complete, so no continuation was needed.
- **Friction:** the broad search also matched `politely` and `politeness` in other scenes and a beat. These were ignored; only the identified scene field was edited.
- **Transcript:** `H1.md`.

## H3 — completed

- **Repository:** `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-jyVSsM\repo`
- **Node:** `script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage`
- **Changed field:** `script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/title`
- **Change:** `retitle`, `I.1 - Cucumber Sandwiches and Marriage` → `I.1 - Cucumber Sandwiches`.
- **Confirmation:** read the node before and in a separate console session after the edit. The resulting title was exact; the node address remained identical. Its stable ID also remained `25c96788-3df6-4aa7-a532-ccc5064303e8`.
- **Calls:** workspace creation → title search → node read → edit → node read. Four project-tool calls; five console launches.
- **Errors/recovery:** none.
- **Tool notes/response:** `Operation 0: the slug is unchanged; use freshenSlug to change the address.` Kept the slug unchanged, as requested; did not invoke `freshenSlug`. Its recommendation is confusing because the brief explicitly lists that operation as unavailable.
- **Friction:** searching `I.1` with `fields=title` also returned I.10 and matching substrings in Act II/III titles. Reading the node added a call but established the original node identity and title.
- **Transcript:** `H3.md`.

## H7 — completed

- **Repository:** `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-BadqWf\repo`
- **Address:** `script/acts/act-i/scenes/i-5-an-engagement-overruled/text`
- **Change:** one contextual `replaceText`, `[Reproachfully.] Mamma!` → `[Reproachfully.] Mother!`, default expected count one.
- **Confirmation:** a separate console read of lines 1–30 showed `GWENDOLEN.` at line 26 and `[Reproachfully.] Mother!` at line 27. Line 6 still read `Mamma! [He tries to rise; she restrains him.] I must beg you to retire.` Line 14 still read `I am engaged to Mr. Worthing, mamma. [They rise together.]`
- **Calls:** workspace creation → search `Mamma!` → contextual edit → read. Three project-tool calls; four console launches.
- **Errors/recovery:** none. Search revealed two `Mamma!` matches; included the reproachful stage direction in the edit to disambiguate before attempting it.
- **Tool notes/response:** edit returned `notes: []`. The read was partial (30 of 36 lines), but included both original exclamations and the changed one; no continuation was necessary.
- **Friction:** no occurrence or line-range selector for replacement; contextual matching was sufficient here.
- **Transcript:** `H7.md`.

## H8 — completed

- **Repository:** `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-OLLzsl\repo`
- **Address:** `script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text`
- **Change:** one `replaceText`, `sir.` → `sir!`, explicitly `expectedCount=6`.
- **Scope check:** read all 73 lines before editing. All six `sir.` occurrences belonged to Lane, so replacing throughout this field did not touch another speaker.
- **Exact changed lines:**
  - 12: `I didn’t think it polite to listen, sir.` → `I didn’t think it polite to listen, sir!`
  - 20: `Yes, sir.` → `Yes, sir!`
  - 27: `Yes, sir. [Hands them on a salver.]` → `Yes, sir! [Hands them on a salver.]`
  - 43: `I attribute it to the superior quality of the wine, sir. I have often` → `I attribute it to the superior quality of the wine, sir! I have often`
  - 51: `I believe it _is_ a very pleasant state, sir. I have had very little` → `I believe it _is_ a very pleasant state, sir! I have had very little`
  - 68: `Thank you, sir. [Lane goes out.]` → `Thank you, sir! [Lane goes out.]`
- **Confirmation:** a separate console read returned all 73 lines, with all six replacements above and no remaining `sir.`. The `sir;` text on lines 36 and 61 was unchanged.
- **Calls:** workspace creation → title search → complete field read → edit → complete field read. Four project-tool calls; five console launches.
- **Errors/recovery:** none.
- **Tool notes/response:** edit returned `notes: []`; both complete reads reported no truncation.
- **Friction:** no speaker-aware replacement operation. Manual inspection established speaker ownership and the required count. The initial title search also returned substring-related titles.
- **Transcript:** `H8.md`.

## H9 — completed

- **Repository:** `C:\Users\mhop\AppData\Local\Temp\cold-open-authoring-Z7HIeE\repo`
- **Address:** `script/acts/act-i/scenes/i-5-an-engagement-overruled/text`
- **Requested phrase:** `She and Jack blow kisses` → `She and Jack exchange kisses`.
- **Exact final text change:** `She and Jack\nblow kisses` → `She and Jack\nexchange kisses`, where `\n` denotes the existing line break.
- **Initial edit:** searching the single-line phrase correctly found the wrapped original on lines 30–31. Replacing with the requested single-line wording succeeded but joined those lines, reducing the field from 36 to 35 lines.
- **Tool note:** `Operation 0: the match spanned a line break that the replacement does not keep.`
- **Response/recovery:** after reading and noticing the layout change, created UTF-8 `H9-batch.txt`. Its additional `replaceText` changed `She and Jack exchange kisses` to `She and Jack\nexchange kisses`, expected count one, restoring the original break without reverting the requested wording. This second edit returned `notes: []`.
- **Confirmation:** the batch read and an additional fresh-session read both returned 36 lines total, with:
  - 30: `In the carriage, Gwendolen! [Gwendolen goes to the door. She and Jack`
  - 31: `exchange kisses to each other behind Lady Bracknell’s back. Lady Bracknell`
  - 32: `looks vaguely about as if she could not understand what the noise was.`
  - 33: `Finally turns round.] Gwendolen, the carriage!`
- **Calls:** workspace creation → search → edit → read → batch (edit, read) → fresh-session read. Six project-tool calls; six console launches. Also one patch-tool call to create the batch file.
- **Errors:** none; the extra edit addressed a successful edit's formatting warning, not a failed command.
- **Friction:** whitespace-normalized matching is useful, but a natural single-line replacement silently changes wrapping unless the warning is acted upon. JSON in a UTF-8 batch was needed here to express the replacement newline reliably. Targeted reads report truncation despite fully containing the relevant direction; no continuation was needed.
- **Transcript:** `H9.md`; **batch:** `H9-batch.txt`.

## Top friction points

1. **Wrapped-text replacement can change layout.** H9 required an extra edit and newline-bearing JSON batch to preserve the original line break; the warning arrived only after mutation.
2. **Targeting is textual rather than semantic.** Title searches produced substring noise; H7 needed contextual matching and H8 required inspecting all speaker turns and counting occurrences manually.
3. **Console/session ceremony and inconsistent guidance.** Every invocation repeats workspace, writable, compact, and transcript flags; revisions/cursors are session-local. The retitle note recommends `freshenSlug`, although the brief says it is unsupported.
