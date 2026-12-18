# Run notes

Every call below used `node spikes\browser-git-authoring\explore.ts --compact --transcript <run folder>\<card>.md`, without `--dir` or `--writable`. Calls are listed in per-card order. No batches or edits were used.

## A1
- `outline /`
- `outline script/acts`
- No errors. Root discovery required a second call. Act scene counts: 10, 14, 7.

## A2
- `outline script/acts/act-ii/scenes`
- No errors or friction; all 14 entries returned in order.

## A4
- `outline script/acts depth=3 limit=200`
- No console errors; all 171 entries returned. Two scenes tie at seven beats.
- Friction: depth 3 returned unnecessary beat entries; the combined shell output was too large, so results were extracted from this run's transcript.

## A10
- `outline script/acts depth=3 limit=200`
- No console errors. Summed scene `textChars.text`: Act I 40,687; Act II 48,721; Act III 26,840.
- Friction: oversized combined shell output; processed this run's transcript. Initial local `Measure-Object` calculation rejected a scriptblock property; recovered by projecting numeric text lengths before summing. No additional console call.

## A11
- `outline script/acts/act-ii/scenes`
- No errors or friction; used position 3, not title numbering.

## B1
- `search "Lady Bracknell" fields=text wholeWord=true limit=5`
- `read script/acts/act-i/scenes/i-3-tea-with-lady-bracknell/text lines=1-25`
- No errors. Search included earlier mentions and was limited; the earliest scene containing her entrance was read to establish her first speech heading, line 9. Requested excerpt supplied the answer without paging.

## B6
- `search Ernest types=scene fields=title`
- No errors. Seven title fields matched, including “Ernests.” Scene addresses were available in outline results.

## B8
- `search "the importance of being earnest" caseSensitive=false limit=200`
- No errors or friction; two fields matched.

## B10
- `search kisses limit=20`
- `read script/acts/act-i/scenes/i-5-an-engagement-overruled/text lines=26-34`
- No errors. Match is on line 31, but the bracketed direction starts on line 30.

## C1
- `search "I didn't think it polite"`
- `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text lines=5-18`
- No errors. Straight apostrophe search matched the curly apostrophe in the text.

## C3
- `read script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff/text lines=150-200`
- `read script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff/text lines=168-172`
- No errors. Initial range established the 172-line endpoint; narrowed to the final five physical lines, including a blank line.

## C6
- `search "both parents"`
- `search "lose both"`
- `read script/acts/act-i/scenes/i-6-the-hand-bag-interview/text lines=109-114`
- First search found nothing because the words are not adjacent in the quotation. Shorter phrasing located it. Quotation starts on line 112.

## D4
- `search christen limit=200`
- No errors. Short stem included “christened” and “christening”; first scene was I.4.

## D5
- `search muffin limit=200`
- No errors. All 20 matches returned; deduplicated to three scenes, including scene-text and beat matches.

## E1
- `search "I didn't think it polite to listen, sir." scope=script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage summary=true`
- `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text lines=11-12`
- No errors. Exactly one match in the scene; copied the quotation's actual curly apostrophe from the read result.

## E5
- `search I.10 wholeWord=true types=scene fields=title`
- `outline script/acts/act-i/scenes/i-10-the-shirt-cuff-secret/beats`
- No errors or friction; all three beats returned in order.

## F1
- `search Jack scope=script/acts/act-iii wholeWord=true summary=true limit=200`
- No errors. Case-sensitive literal “Jack” search over all fields in Act III returned `totalMatches=30`; no truncation.

## F5
- `read script/acts/act-iv`
- Expected `not_found`: no act at that address; suggestions were act-i, act-ii, act-iii. This establishes nonexistence; no recovery needed.

## G2
- `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage lines=1-10`
- `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text lines=1-10`
- First call returned `invalid_argument`: line ranges require a text field. Followed its suggested text address; succeeded.

## G3
- `search "cucumber sandwiches" types=scene fields=title`
- `search "cucumber sandwiches" types=scene fields=title caseSensitive=false`
- `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage`
- First search found nothing because matching defaults to case-sensitive. Case-insensitive retry located the title; node read confirmed the scene address.

## Cross-card processing
- Read only this brief and this run's generated transcripts, never source, fixtures, or other evaluation files.
- Large combined outputs were avoided on recovery by parsing JSON blocks from this run's transcripts and printing selected fields.
- Initial transcript decoding in Windows PowerShell showed mojibake in quotation excerpts; subsequent reads explicitly used UTF-8. Final quote and first-line text preserve the returned Unicode punctuation.
- Final validation passed: valid JSON, 20 answer keys, 20 card transcripts, and every answer address plus the exact quote and first line present in console results. Initial validation needed `@(...).Count` for PowerShell property enumeration; rerun succeeded.
