# Read evaluation notes

All project calls used the read-only console with `--compact --transcript <run folder>\<card>.md`; no --dir or --writable. No batch files were used. Counts below are project-tool calls, not shell or transcript-processing calls. Addresses in answers come from console results. Only the brief and this run’s generated console output were read.

## A1

Project-tool calls: 2.

1. `outline /`
2. `outline script depth=2`

Errors: None.

Friction/recovery: Root outline required a follow-up at script. Depth 2 returned scene detail beyond the act-count requirement.

## A2

Project-tool calls: 1.

1. `outline script/acts/act-ii`

Errors: None.

Friction/recovery: None; all 14 scenes returned in order.

## A4

Project-tool calls: 1.

1. `outline script depth=4 limit=200`

Errors: None.

Friction/recovery: Depth 4 overfetched beats; depth 2 would have sufficed. Combined shell output exceeded the display limit; parsed this run’s transcript. All 180 entries were present, with no project pagination.

## A10

Project-tool calls: 1.

1. `outline script/acts depth=2 limit=200`

Errors: None.

Friction/recovery: Summed scene textChars.text only (excluding titles and beats): script/acts/act-i=40687, script/acts/act-ii=48721, script/acts/act-iii=26840.

## A11

Project-tool calls: 1.

1. `outline script/acts/act-ii`

Errors: None.

Friction/recovery: Used position 3 rather than interpreting the title number.

## B1

Project-tool calls: 1.

1. `search "LADY BRACKNELL" types=scene fields=text limit=1`

Errors: None.

Friction/recovery: Limited search intentionally returned only the first match; no continuation needed. Uppercase match is a speech heading. Combined shell output was truncated; read this run’s transcript.

## B6

Project-tool calls: 1.

1. `search Ernest types=scene fields=title caseSensitive=false limit=200`

Errors: None.

Friction/recovery: Substring search includes Ernests and possessives; mapped title fields to scene addresses returned by outline.

## B8

Project-tool calls: 1.

1. `search "the importance of being earnest" caseSensitive=false limit=200`

Errors: None.

Friction/recovery: Case-insensitive search returned two fields. Combined shell display was truncated; read this run’s transcript. The final speech lacks the initial “the”, so is not a match.

## B10

Project-tool calls: 2.

1. `search kisses types=scene fields=text limit=20`
2. `read script/acts/act-i/scenes/i-5-an-engagement-overruled/text lines=27-33`

Errors: None.

Friction/recovery: Search hit “kisses” on line 31; reading context established the direction starts on line 30.

## C1

Project-tool calls: 2.

1. `search "I didn't think it polite" types=scene fields=text`
2. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text lines=7-17`

Errors: None.

Friction/recovery: Search normalizes the straight apostrophe to the exact curly-apostrophe text. Read nearby lines for the exchange.

## C3

Project-tool calls: 2.

1. `read script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff/text lines=9999-10003`
2. `read script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff/text lines=168-172`

Errors: invalid_argument: lines.from exceeds the field's 172 lines.

Friction/recovery: Out-of-range probe returned invalid_argument and the 172-line boundary; recovered by reading 168–172.

## C6

Project-tool calls: 3.

1. `search "both parents" types=scene fields=text`
2. `search lose scope=script/acts/act-i/scenes/i-6-the-hand-bag-interview fields=text`
3. `read script/acts/act-i/scenes/i-6-the-hand-bag-interview/text lines=111-114`

Errors: None.

Friction/recovery: Literal “both parents” found nothing because the wording is “lose both”. Recovered with “lose” in the interview scene and read the quotation.

## D4

Project-tool calls: 1.

1. `search christen caseSensitive=false limit=1`

Errors: None.

Friction/recovery: Used shortest stem “christen”; first match is “christened” in I.4. Intentional limit 1; no continuation needed.

## D5

Project-tool calls: 1.

1. `search muffin caseSensitive=false summary=true limit=200`

Errors: None.

Friction/recovery: Summary search includes titles and beats; excluded title-only groups and deduplicated scene addresses. Every included scene has a text mention.

## E1

Project-tool calls: 2.

1. `search polite types=scene fields=text limit=200`
2. `search "I didn't think it polite to listen, sir." scope=script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage fields=text`

Errors: None.

Friction/recovery: Located Lane’s reply, then confirmed the complete quoted sentence has exactly one match in that scene.

## E5

Project-tool calls: 1.

1. `outline script/acts/act-i/scenes/i-10-the-shirt-cuff-secret`

Errors: None.

Friction/recovery: None; all three beats returned in order.

## F1

Project-tool calls: 2.

1. `search Jack scope=script/acts/act-iii wholeWord=true limit=200`
2. `search Jack scope=script/acts/act-iii wholeWord=true caseSensitive=false limit=200`

Errors: None.

Friction/recovery: First search returned all 30 exact-case whole-word “Jack” matches. Additional case-insensitive check returned 73 including JACK headings; answer retains the requested literal “Jack” case (unlike B8, no case-insensitive requirement was specified). Both result sets are complete.

## F5

Project-tool calls: 1.

1. `read script/acts/act-iv`

Errors: not_found: No act at script/acts/act-iv

Friction/recovery: not_found is the requested negative existence result; no recovery necessary.

## G2

Project-tool calls: 2.

1. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage lines=1-10`
2. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text lines=1-10`

Errors: invalid_argument: lines is accepted only with a text field, not a node.

Friction/recovery: Node read with lines returned invalid_argument and suggested textFields; recovered by reading the supplied /text address.

## G3

Project-tool calls: 3.

1. `read "cucumber sandwiches"`
2. `search "cucumber sandwiches" types=scene fields=title caseSensitive=false`
3. `read script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage`

Errors: invalid_address: Invalid address segment "cucumber sandwiches" in cucumber sandwiches

Friction/recovery: Title-as-address read returned invalid_address. Recovered with case-insensitive title search, then read the scene address previously returned in outline.

