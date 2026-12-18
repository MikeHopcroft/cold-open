# Annotation cards

Cards ran sequentially, each in a new retained disposable workspace. Only the brief and console results were read. Every project-tool call used `node spikes\browser-git-authoring\explore.ts --compact --dir <card repository from answers.json> --writable --transcript C:\git\cold-open\spikes\browser-git-authoring\eval\runs\2026-12-18-annotations\<card>.md`, followed by the arguments below. Counts exclude the workspace-creation command; each card also had one `node spikes\browser-git-authoring\explore.ts --new-workspace` call immediately before its project-tool calls. No batch files were needed.

## H2

Changed: added “Tighten before Gwendolen leaves.” across I.5 lines 1–33, excluding the final Gwendolen turn (speaker on line 35, reply and exit direction on line 36).

Calls in order (3 project-tool calls; 4 console invocations including workspace creation):

1. `search I.5 wholeWord=true fields=title`
2. `read script/acts/act-i/scenes/i-5-an-engagement-overruled/text`
3. `edit annotate field=script/acts/act-i/scenes/i-5-an-engagement-overruled/text slug=tighten-before-gwendolen-leaves "body=Tighten before Gwendolen leaves." lines=1-33`

Results: search identified one title; the 36-line scene established the boundary. Edit added `annotations/tighten-before-gwendolen-leaves`, range 0–1190; its note confirmed coverage of lines 1–33 and files were written. Errors/recovery: none. Friction: “all except final reply” required interpreting the boundary as excluding the entire final turn, including its speaker and exit direction.

## H17

Changed: attached “Too stiff?” to Lane's complete requested line in I.1.

Calls in order (2 project-tool calls; 3 console invocations including workspace creation):

1. `search "I didn't think it polite to listen, sir."`
2. `edit annotate field=script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text slug=too-stiff "body=Too stiff?" "find=I didn't think it polite to listen, sir."`

Results: one match at line 12, preceded by `LANE.`; the stored text uses a curly apostrophe. Edit added `annotations/too-stiff`, range 313–353; its note confirmed line 12 coverage and files were written. Errors/recovery: none. Friction: none; straight-apostrophe input matched the stored typography.

## H18

Changed: attached “Check tone.” to Lane's requested line, then replaced only “polite” with “proper”.

Calls in order (3 project-tool calls; 4 console invocations including workspace creation):

1. `search "I didn't think it polite to listen, sir."`
2. `edit annotate field=script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text slug=check-tone "body=Check tone." "find=I didn't think it polite to listen, sir."`
3. `edit replaceText field=script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text find=polite replace=proper lines=12-12`

Results: unique match at line 12. Annotation creation confirmed its line-12 attachment. Replacement diff showed only `polite` → `proper`, retaining the curly apostrophe. The replacement result reported `annotations/check-tone` as `touched`, still attached to the same text field at range 313–353, line 12, and files were written. No detached annotation was reported. Errors/recovery: none. Friction: none.

## H19

Changed: attached “Shorter?” to the complete I.3 title and resolved the note.

Calls in order (3 project-tool calls; 4 console invocations including workspace creation):

1. `search I.3 wholeWord=true fields=title`
2. `edit annotate field=script/acts/act-i/scenes/i-3-tea-with-lady-bracknell/title slug=shorter "body=Shorter?"`
3. `edit setField field=annotations/shorter/resolved value=true`

Results: unique title match, `I.3 - Tea with Lady Bracknell`. Annotation covered the whole title, range 0–29, line 1; creation note confirmed coverage. Final edit reported `annotations/shorter/resolved` changing from boolean false to boolean true, with project metadata written. Errors/recovery: none. Friction: none.
