# Run notes

Read only `agent-brief.md` for instructions. All project exploration used the read-only console from the repository root, without `--dir` or `--writable`. No batch files were used.

Each call below has the prefix `node spikes\browser-git-authoring\explore.ts --compact --transcript spikes\browser-git-authoring\eval\runs\2026-12-18-variance\run-2\<card>.md`. Calls are listed in order within each card. Repeated calls appended to that card's transcript. Addresses shared between cards came from console results, including the complete scene outline in A10.

## A1
1. `outline / depth=1`
2. `outline script/acts depth=1`

Result: three acts with 10, 14, and 7 scenes. Errors: none. Friction: root discovery needed one extra call.

## A2
1. `outline script/acts/act-ii/scenes depth=1`

Result: all 14 scene addresses, ordered by position. Errors: none. Friction: its shell call also contained the overly deep A4 outline, so the combined shell output was too large; read this run's A2 transcript instead.

## A4
1. `outline script/acts depth=3 limit=200`
2. `outline script/acts depth=2 limit=200`

Result: III.3 and III.7 tie at seven beats. Errors: no console errors. Friction: depth 3 unnecessarily included beats and made combined shell output too large; recovered with depth 2, which reports scene child counts directly.

## A10
1. `outline script/acts depth=2 limit=200`

Summed each scene's reported `textChars.text` by act: I = 40,687; II = 48,721; III = 26,840. Result: Act III. Errors/friction: none. Arithmetic used only this run's transcript.

## A11
1. `outline script/acts/act-ii/scenes depth=1`

Result: position 3 is II.3, A Card from Ernest Worthing. Errors/friction: none.

## B1
1. `search "Lady Bracknell" fields=text wholeWord=true limit=5`
2. `read script/acts/act-i/scenes/i-3-tea-with-lady-bracknell/text lines=1-25`

Result: her first speech heading is line 9, first spoken line 10. Errors: none. Friction: initial search included earlier mentions and a beat; inspected the first entrance scene rather than paging all 62 matches.

## B6
1. `search Ernest types=scene fields=title caseSensitive=false limit=200`

Result: seven scene titles, including "Ernests". Scene node addresses copied from the outline results. Errors/friction: none.

## B8
1. `search "the importance of being earnest" caseSensitive=false limit=200`

Result: two fields; complete, untruncated result. Errors/friction: none.

## B10
1. `search kisses limit=20`
2. `read script/acts/act-i/scenes/i-5-an-engagement-overruled/text lines=26-34`

Result: direction starts within line 30; "blow kisses" continues on line 31. Errors: none. Friction: needed neighboring lines to identify the direction's actual start.

## C1
1. `search "I didn't think it polite to listen." limit=20`
2. `search "I didn't think it polite" limit=20`
3. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text lines=5-18`

Result: Lane's line 12, with preceding question and following reply read. Errors: none. Friction: full requested phrase returned zero matches because the actual sentence ends "to listen, sir."; shortening recovered it.

## C3
1. `outline script/acts/act-iii/scenes depth=1`
2. `read script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff/text lines=1-1`
3. `read script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff/text lines=168-172`

Result: final text has 172 lines; last five are 168-172, including the blank line and TABLEAU. Errors: none. Friction: an initial one-line read was needed to learn lineCount.

## C6
1. `search "both parents" limit=20`
2. `search "lose one parent" limit=10`
3. `read script/acts/act-i/scenes/i-6-the-hand-bag-interview/text lines=111-115`

Result: quotation spans lines 112-113; selected line 113, "lose both looks like carelessness. Who was your father? He was". Errors: none. Friction: "both parents" is not the literal wording; shorter quotation search recovered it.

## D4
1. `search christen caseSensitive=false limit=30`

Result: first scene is I.4, with "christened" at line 90 and "christening" in a beat. Errors: none. Friction: result was truncated at 30 of 34 matches, but the first narrative-order match already answers the question; no continuation required.

## D5
1. `search muffin caseSensitive=false summary=true limit=200`

Result: three scenes with text or beat mentions; deduplicated scene addresses, copied from outline results. Errors/friction: none.

## E1
1. `search "I didn't think it polite to listen, sir." scope=script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage summary=true`

Result: exactly one occurrence in the entire scene subtree. Used the exact curly-apostrophe text returned by the C1 read. Errors/friction: none; straight apostrophe in the console query matched correctly.

## E5
1. `outline script/acts/act-i/scenes/i-10-the-shirt-cuff-secret depth=1`

Result: three beat addresses in position order. Errors/friction: none.

## F1
1. `search Jack scope=script/acts/act-iii wholeWord=true summary=true limit=200`

Result: `totalMatches` is 30 across 24 fields. Errors/friction: none. Used the console's default case-sensitive matching and all fields in Act III; did not confuse group count with match count.

## F5
1. `read script/acts/act-iv`

Result: `not_found`, "No act at script/acts/act-iv", with the three existing acts suggested. This expected error establishes `exists: false`; no recovery required. Friction: none.

## G2
1. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage lines=1-10`
2. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text lines=1-10`

First call returned `invalid_argument`: lines are accepted only with a text field, not a node. Recovered by copying its suggested `/text` address. Result includes the exact numbered line 1 in answers.json. Friction: one recovery call.

## G3
1. `search "cucumber sandwiches" types=scene fields=title caseSensitive=false`
2. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage`

Result: resolved and read the scene node, I.1. Node address had already been returned by the outlines. Errors/friction: none.
