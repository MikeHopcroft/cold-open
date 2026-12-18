# Read evaluation notes

All project calls used `node spikes\browser-git-authoring\explore.ts --compact --transcript spikes\browser-git-authoring\eval\runs\2026-12-18-regression-1\<card>.md`, followed by the arguments below. No writable flags or batches were used. Repeated invocations appended to each card's transcript. Addresses used in later cards were available from earlier console results. Counts exclude shell operations and reading the brief/transcripts.

## A1 — 1 call
1. `outline / depth=3 limit=200`

Errors: none. Friction: root outline also returned character metadata; act child counts supplied the answer.

## A2 — 1 call
1. `outline script/acts/act-ii/scenes limit=200`

Errors: none. Friction: none; narrative order and positions were explicit.

## A4 — 1 call
1. `outline script/acts depth=2 limit=200`

Errors: none. Friction: manually compared scene beat counts; two scenes tied at seven.

## A10 — 1 call
1. `outline script/acts depth=2 limit=200`

Errors: none. Friction: no act-level text sum; summed returned scene `textChars.text` locally from the transcript: Act I 40,687; Act II 48,721; Act III 26,840.

## A11 — 1 call
1. `outline script/acts/act-ii/scenes limit=200`

Errors: none. Friction: none; selected position 3.

## B1 — 2 calls
1. `search "Lady Bracknell" types=scene fields=text wholeWord=true limit=1`
2. `search "LADY BRACKNELL." types=scene fields=text limit=1`

Errors: none. Recovery: the first result was someone mentioning her, not her speech; searched the uppercase speech heading instead. Friction: case-sensitive heading convention required a second call. Intentionally requested only the first match; no pagination needed.

## B6 — 1 call
1. `search Ernest types=scene fields=title caseSensitive=false limit=200`

Errors: none. Friction: removed field suffixes using scene addresses already returned by outlines; included the title containing plural “Ernests.”

## B8 — 1 call
1. `search "the importance of being earnest" caseSensitive=false limit=200`

Errors: none. Friction: none; two matching fields, including a beat.

## B10 — 2 calls
1. `search kisses types=scene fields=text limit=200`
2. `read script/acts/act-i/scenes/i-5-an-engagement-overruled/text lines=25-33`

Errors: none. Friction: the match was on line 31, but the stage direction starts on line 30; the read resolved this distinction.

## C1 — 3 calls
1. `search "I didn't think it polite to listen." types=scene fields=text limit=20`
2. `search polite types=scene fields=text limit=20`
3. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text lines=8-17`

Errors: none, but the initial search returned no matches. Recovery: shortened the query and read the exchange. Friction: the request's sentence ends with a period after “listen”; the actual reply continues “listen, sir.”

## C3 — 2 calls
1. `read script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff`
2. `read script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff/text lines=168-172`

Errors: none. Friction: needed the scene summary's lineCount before selecting the last five lines; the range includes a blank line and TABLEAU.

## C6 — 3 calls
1. `search "both parents" types=scene fields=text limit=20`
2. `search parents types=scene fields=text limit=20`
3. `read script/acts/act-i/scenes/i-6-the-hand-bag-interview/text lines=108-118`

Errors: none, but the initial search returned no matches. Recovery: shortened the query, then read the nearby speech. Friction: “both parents” is not a contiguous phrase in the passage; Bracknell says “lose both looks like carelessness.”

## D4 — 1 call
1. `search christening caseSensitive=false wholeWord=true limit=1`

Errors: none. Friction: first mention is in a beat of I.4, not the later scene titled with “Christening.” Used the earliest mention anywhere in the scene subtree. Intentionally requested only the first result.

## D5 — 1 call
1. `search muffins caseSensitive=false summary=true limit=200`

Errors: none. Friction: collapsed title, text, and beat matches to unique scenes; both returned scenes also have scene-text mentions.

## E1 — 2 calls
1. `search polite scope=script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage fields=text limit=200`
2. `search "I didn't think it polite to listen, sir." scope=script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage fields=text limit=200`

Errors: none. Friction: none; the full reply matched once. Answer preserves the exact curly apostrophe returned by the tool; straight apostrophe input was normalized.

## E5 — 1 call
1. `outline script/acts/act-i/scenes/i-10-the-shirt-cuff-secret depth=1 limit=200`

Errors: none. Friction: none; all three beat addresses returned in order.

## F1 — 1 call
1. `search Jack scope=script/acts/act-iii wholeWord=true summary=true limit=200`

Errors: none. Friction: used `totalMatches` (30), not group count (24). Search retains the documented default case sensitivity and includes beats as well as scene fields.

## F5 — 1 call
1. `read script/acts/act-iv`

Error: `not_found`, “No act at script/acts/act-iv,” with existing-act suggestions. Recovery: none needed; this directly establishes `exists: false`. Friction: expected negative lookup exits with code 1.

## G2 — 2 calls
1. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage lines=1-10`
2. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text lines=1-10`

Error: `invalid_argument`, lines accepted only with a text field, not a node. Recovery: copied the text-field address from the error's `textFields` and retried. Friction: scene-address line reads require this explicit field-selection step.

## G3 — 1 call
1. `search "cucumber sandwiches" types=scene fields=title caseSensitive=false limit=200`

Errors: none. Friction: none; one title match resolved to the scene address previously returned by the outline.

Total: 29 project-tool calls across 20 cards.
