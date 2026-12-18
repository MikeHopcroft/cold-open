# Edit run

Each card started with a separate `node spikes\browser-git-authoring\explore.ts --new-workspace`. Repositories are in answers-edit.json and remain retained. Every project-tool call used `node spikes\browser-git-authoring\explore.ts --compact --dir <card repository> --writable --transcript <run folder>\<card>.md`. Calls below list the remaining arguments in order. Counts exclude workspace creation (one additional console invocation per card). No direct fixture/source reads or workspace writes were used.

Address abbreviations below are for readability only; actual console commands used complete addresses copied from results:

- S1 = script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage
- S5 = script/acts/act-i/scenes/i-5-an-engagement-overruled
- S9 = script/acts/act-i/scenes/i-9-packing-for-bunbury
- S10 = script/acts/act-i/scenes/i-10-the-shirt-cuff-secret

## H1 — 2 project-tool calls
1. `search polite wholeWord=true`
2. `edit replaceText field=S1/text find=polite replace=proper lines=12-12`

Changed only Lane's adjective. Diff confirmed line 12 and retained curly apostrophe. Search also found an unrelated Act II beat; line/field restriction excluded it. No errors.

## H2 — 3 project-tool calls
1. `search I.5 wholeWord=true fields=title`
2. `read S5/text`
3. `edit annotate field=S5/text slug=tighten-before-gwendolen-leaves "body=Tighten before Gwendolen leaves." lines=1-34`

Added the note over the scene text preceding the final Gwendolen speaker/reply (lines 35-36). Annotation result normalized the trailing blank line away and reported lines 1-33, range 0-1191. No dialogue changed. No errors; excluding the final turn required identifying its speaker label as well as its reply.

## H3 — 2 project-tool calls
1. `search I.1 wholeWord=true fields=title`
2. `edit retitle node=S1 "title=I.1 - Cucumber Sandwiches"`

Changed title; result explicitly confirmed unchanged address/slug. No errors or friction.

## H7 — 2 project-tool calls
1. `search Mamma! wholeWord=true`
2. `edit replaceText field=S5/text find=Mamma! replace=Mother! lines=27-27`

Search returned two instances. Diff confirmed only the reproachful line changed, retaining its direction and punctuation. No errors; line restriction disambiguated.

## H8 — 3 project-tool calls
1. `search I.1 wholeWord=true fields=title`
2. `read S1/text`
3. `edit replaceText field=S1/text find=sir. replace=sir! expectedCount=6`

Read established all six literal `sir.` instances belonged to Lane. Diff changed lines 12, 20, 27, 43, 51, 68 only; `sir;` remained unchanged. No errors. Full 73-line scene read was used to verify speaker ownership across the scene.

## H9 — 2 project-tool calls
1. `search "She and Jack blow kisses"`
2. `edit replaceText field=S5/text "find=She and Jack blow kisses" "replace=She and Jack exchange kisses"`

Changed only `blow` to `exchange` on line 31. Match crossed a physical newline; result notes confirmed original line breaks and unchanged words were retained. No errors.

## H10 — 2 project-tool calls
1. `search "I didn't think it polite to listen, sir."`
2. `edit replaceText field=S1/text "find=I didn't think it polite to listen, sir." "replace=I didn't think it proper to listen, sir."`

Diff showed only polite/proper. Notes confirmed unchanged words retained original typography; curly apostrophe survived straight-apostrophe input. No errors or friction.

## H11 — 3 project-tool calls
1. `search I.10 wholeWord=true fields=title`
2. `outline S10 depth=1`
3. `edit setField field=S10/beats/jack-returns-praising-gwendolen-but-algernon-s-laughter/text "value=Jack returns, praising Gwendolen; Algernon laughs."`

Outline identified position 1. Field-change result confirmed requested beat text, without changing scene dialogue. No errors or friction.

## H12 — 3 project-tool calls
1. `search Lane wholeWord=true types=character`
2. `read script/characters/lane`
3. `edit setField field=script/characters/lane/description "value=Algernon's manservant; discreet about champagne."`

Changed character description only. Result confirmed old/new values and project.json persistence. No errors or friction.

## H13 — 3 project-tool calls
1. `search I.9 wholeWord=true fields=title`
2. `search I.10 wholeWord=true fields=title`
3. One `edit` with two retitle operations, through UTF-8 H13-batch.txt: S9 to `I.9 - Packing for the Country`, S10 to `I.10 - The Cuff Secret`.

Both titles changed in the same atomic edit. Notes confirmed both addresses unchanged. No errors. Batch file avoided PowerShell JSON quoting issues.

## H14 — 1 project-tool call
1. `edit move`

Refused: console returned `unsupported`, "Operation 0: move is not implemented yet." Revision stayed unchanged; no changes or files were reported. The brief already stated move was unavailable; this call confirmed it. No workaround attempted and workspace left unchanged.

## H15 — 3 project-tool calls
1. `search "Act I" wholeWord=true fields=title`
2. `outline script/acts/act-i depth=1`
3. `edit retitle node=S10 "title=I.10 - A Secret Written on a Cuff"`

Outline established ten scenes with S10 last, at position 10. Result confirmed title and unchanged address. No errors or friction.

## H16 — 3 project-tool calls
1. `search I.1 wholeWord=true fields=title`
2. `read S1/text lines=8-28`
3. `edit replaceText field=S1/text find=sir. replace=sir! expectedCount=3 lines=12-27`

Changed first three replies only (lines 12, 20, 27), confirmed by diff. Read was intentionally bounded; truncation indicated other lines existed, but all requested replies were visible, so no continuation needed. No errors.

## H17 — 2 project-tool calls
1. `search "I didn't think it polite to listen, sir."`
2. `edit annotate field=S1/text slug=too-stiff "body=Too stiff?" "find=I didn't think it polite to listen, sir."`

Added annotations/too-stiff. Result/notes confirmed target line 12, range 313-353. Dialogue unchanged. No errors or friction.

## H18 — 4 project-tool calls
1. `search "I didn't think it polite to listen, sir."`
2. `edit annotate field=S1/text slug=check-tone "body=Check tone." "find=I didn't think it polite to listen, sir."`
3. `edit replaceText field=S1/text find=polite replace=proper lines=12-12`
4. `read annotations/check-tone`

Added note before editing. Diff confirmed adjective replacement and retained typography; annotation effect was `touched`, still targeting range 313-353 on line 12. Read confirmed body, target reference, retained range, and touched=true rather than detachment. No errors.

## H19 — 3 project-tool calls
1. `search I.3 wholeWord=true fields=title`
2. `edit annotate field=script/acts/act-i/scenes/i-3-tea-with-lady-bracknell/title slug=shorter "body=Shorter?"`
3. `edit setField field=annotations/shorter/resolved value=true`

Attached note over the whole title (range 0-29); result confirmed resolved changed from false to boolean true. Title unchanged. No errors or friction.

Total: 41 project-tool calls, plus 16 workspace-creation invocations. H14 was the only unsupported request. All other edit outputs reported persisted files.
