# Run notes

Every console call used `node spikes\browser-git-authoring\explore.ts --compact --transcript <run folder>\<card>.md`, without `--dir` or `--writable`. Calls below are in per-card order. No batch files or edits were used.

## A1
1. `outline / depth=1`
2. `outline script/acts depth=1`

No errors. Root identified the script; act child counts supplied 10, 14, 7.

## A2
1. `outline script/acts/act-ii depth=1`

No errors or friction; 14 scenes in order.

## A4
1. `outline script/acts depth=2 limit=200`

No console errors. Maximum beat count was 7, tied between III.3 and III.7. Combined shell output exceeded the display limit; summarized this run's console transcript instead.

## A10
1. `outline script/acts depth=2 limit=200`

No console errors. Summed scene `textChars.text`: Act I 40,687; Act II 48,721; Act III 26,840. First local PowerShell aggregation failed because this version did not accept the calculated property passed to Measure-Object; recovered by projecting numeric values before summing. Combined output display overflow was handled using this run's transcript.

## A11
1. `outline script/acts/act-ii depth=1`

No errors; selected position 3.

## B1
1. `search "Lady Bracknell" types=scene fields=text wholeWord=true limit=5`
2. `search "LADY BRACKNELL." types=scene fields=text limit=3`

No errors. Initial search found mentions rather than speech headings; uppercase heading search located the first speech at line 9. Both results were limited, but narrative-first matches answered the question without pagination.

## B6
1. `search Ernest types=scene fields=title caseSensitive=false limit=200`

No errors. Seven scene-title fields matched, including plural Ernests.

## B8
1. `search "the importance of being earnest" caseSensitive=false limit=200`

No errors; two matching fields. The final speech says "the vital Importance", so it does not contain this literal phrase.

## B10
1. `search kisses types=scene fields=text limit=20`
2. `read script/acts/act-i/scenes/i-5-an-engagement-overruled/text lines=25-33`

No errors. Match was at line 31; reading context showed the direction begins on line 30.

## C1
1. `search "I didn't think it polite to listen." limit=20`
2. `search "I didn't think it polite" limit=20`
3. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text lines=8-16`

Initial query returned no matches: the speech continues ", sir." rather than ending after "listen". Shorter query recovered the exchange and line 12.

## C3
1. `outline script/acts/act-iii depth=1`
2. `read script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff`
3. `read script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff/text lines=168-172`

No errors. Node summary supplied 172 lines; final five include a blank line and TABLEAU.

## C6
1. `search "both parents" limit=20`
2. `search parents limit=20`
3. `read script/acts/act-i/scenes/i-6-the-hand-bag-interview/text lines=108-118`

Initial phrase returned no matches; shorter query located the exchange. Lady Bracknell's quotation begins at line 112.

## D4
1. `search christen types=scene fields=text limit=200`

No errors. First text mention is I.4, before the scene titled Mourning and a Christening.

## D5
1. `search muffin summary=true limit=200`

No errors. Five matching text fields belong to three distinct scenes; beat mentions were included.

## E1
1. `search polite limit=200`
2. `search "I didn't think it polite to listen, sir." scope=script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage summary=true`

No errors. Full reply matches once; answer preserves the returned curly apostrophe. No edit attempted.

## E5
1. `search I.10 types=scene fields=title wholeWord=true`
2. `outline script/acts/act-i/scenes/i-10-the-shirt-cuff-secret depth=1`

No errors; three beat addresses returned in order.

## F1
1. `search Jack scope=script/acts/act-iii summary=true limit=200`
2. `search Jack scope=script/acts/act-iii wholeWord=true summary=true limit=200`

No errors. Repeated with wholeWord as recommended for names; total remained 30. Case sensitivity retained the console default.

## F5
1. `read script/acts/act-iv`

Expected not_found error confirmed absence; suggested acts I, II, III. No recovery needed.

## G2
1. `search I.1 types=scene fields=title wholeWord=true`
2. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage lines=1-10`
3. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text lines=1-10`

Scene-address read with lines returned invalid_argument. Error listed textFields; used the supplied text address and recovered.

## G3
1. `search "cucumber sandwiches" types=scene fields=title caseSensitive=false`
2. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage`
3. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text lines=1-10`

No errors. Title search resolved the scene; node read returned summary, then text read returned opening lines.
