# Read-tool evaluation: D–G

22 cards addressed; no content question left unanswered. G4's foreign search cannot itself be resumed; a fresh, known search was successfully paged instead.

Counts below count console tool attempts, including CLI parse failures, not shell calls to create/read evaluation files. There were 49 attempts: 47 reached a read tool and appear in transcripts; two CLI failures did not. One additional PowerShell parse failure executed no console command.

## Address key

The following are exact scene addresses copied from outputs. Below, `S(I.1)/text`, for example, means the complete I.1 address below followed by `/text`. Beat addresses use the same explicit prefix notation.

| Scene | Address |
|---|---|
| I.1 | `script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage` |
| I.2 | `script/acts/act-i/scenes/i-2-the-cigarette-case-and-bunburying` |
| I.3 | `script/acts/act-i/scenes/i-3-tea-with-lady-bracknell` |
| I.4 | `script/acts/act-i/scenes/i-4-the-importance-of-the-name-ernest` |
| I.5 | `script/acts/act-i/scenes/i-5-an-engagement-overruled` |
| I.6 | `script/acts/act-i/scenes/i-6-the-hand-bag-interview` |
| I.7 | `script/acts/act-i/scenes/i-7-ernest-s-proposed-demise` |
| I.8 | `script/acts/act-i/scenes/i-8-the-country-address` |
| I.9 | `script/acts/act-i/scenes/i-9-packing-for-bunbury` |
| I.10 | `script/acts/act-i/scenes/i-10-the-shirt-cuff-secret` |
| II.1 | `script/acts/act-ii/scenes/ii-1-lessons-diaries-and-a-lost-novel` |
| II.2 | `script/acts/act-ii/scenes/ii-2-a-headache-and-a-stroll` |
| II.3 | `script/acts/act-ii/scenes/ii-3-a-card-from-ernest-worthing` |
| II.4 | `script/acts/act-ii/scenes/ii-4-the-wicked-cousin` |
| II.5 | `script/acts/act-ii/scenes/ii-5-a-case-against-celibacy` |
| II.6 | `script/acts/act-ii/scenes/ii-6-mourning-and-a-christening` |
| II.7 | `script/acts/act-ii/scenes/ii-7-the-brother-in-the-dining-room` |
| II.8 | `script/acts/act-ii/scenes/ii-8-a-forced-reconciliation` |
| II.9 | `script/acts/act-ii/scenes/ii-9-the-unwelcome-guest` |
| II.10 | `script/acts/act-ii/scenes/ii-10-an-engagement-already-written` |
| II.11 | `script/acts/act-ii/scenes/ii-11-rival-ernests-at-tea` |
| II.12 | `script/acts/act-ii/scenes/ii-12-ernest-becomes-uncle-jack` |
| II.13 | `script/acts/act-ii/scenes/ii-13-neither-man-is-ernest` |
| II.14 | `script/acts/act-ii/scenes/ii-14-recriminations-and-muffins` |
| III.1 | `script/acts/act-iii/scenes/iii-1-dignified-silence` |
| III.2 | `script/acts/act-iii/scenes/iii-2-explanations-and-self-sacrifice` |
| III.3 | `script/acts/act-iii/scenes/iii-3-fortune-guardianship-and-a-standoff` |
| III.4 | `script/acts/act-iii/scenes/iii-4-the-name-miss-prism` |
| III.5 | `script/acts/act-iii/scenes/iii-5-where-is-that-baby` |
| III.6 | `script/acts/act-iii/scenes/iii-6-trunks-overhead` |
| III.7 | `script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff` |

## D1 — Cecily's appearances

**Calls: 8. Errors: none.**

Speaking scenes: II.1–II.4, II.7–II.8, II.10–II.13; III.1–III.3, III.6–III.7. These 15 scenes have `CECILY.` speaker matches in their `/text` fields. Also count III.4–III.5 for onstage presence: III.4 continues III.3 without her exit, and III.5 line 14 explicitly places her among those being shielded from hearing details. Thus, counting silent presence: **17 scenes**, including all seven scenes of Act III.

Notes: "Cecily" finds mentions, not appearances; the initial case-sensitive `Cecily.` search was insufficient. Uppercase speaker search helps but misses silent presence. The first outline was unnecessarily large (180 entries).

## D2 — Characters absent from Act I

**Calls: 9. Errors: none.**

Rev. Canon Chasuble, D.D.; Merriman; Cecily Cardew; Miss Prism. Searching their uppercase speaker labels within `script/acts/act-i` returned zero matches across all ten scene texts. The other five roster characters have dialogue.

Notes: No cast-by-scene query exists in the brief; nine individual speaker checks were wasteful. Absence of dialogue alone is not a general guarantee of absence from stage; the tools do not expose structured appearance metadata.

## D3 — I.2 cigarette-case coverage

**Calls: 1. Errors: none.**

Yes. The six-beat outline includes Algernon using the cigarette case to demand an explanation of Cecily, the inscription exposing Jack's two names, and Jack admitting Cecily is his ward:

- `S(I.2)/beats/algernon-withholds-his-consent-and-uses-jack-s-cigarette`
- `S(I.2)/beats/the-inscription-exposes-jack-s-two-names-defeating-his`
- `S(I.2)/beats/jack-admits-that-cecily-is-his-ward-and`

Notes: Beat summaries directly answer this; they do not supply coverage line spans.

## D4 — First christening mention

**Calls: 1. Errors: none.**

**I.4**, `S(I.4)/text`, line **90**: “Gwendolen, I must get christened at once—I mean we must get married at”.

Notes: Searching the stem `christen` avoids missing inflected forms. The later II.6 title is not the first textual mention.

## D5 — Muffin scenes

**Calls: 1. Errors: none.**

- `S(II.14)/text`: 16 matches, first at line 63.
- `S(III.1)/text`: 1 match, line 11.
- `S(III.3)/text`: 1 match, line 253.

Notes: `summary=true` is efficient here; the search was case-sensitive `muffin`, including plural occurrences.

## D6 — Title/number consistency

**Calls: 2.**

No inconsistency found: all 31 scene title prefixes match their scene addresses and narrative numbering (I.1–I.10, II.1–II.14, III.1–III.7).

Error/recovery: A whitespace query returned `invalid_argument: query must be a string.` Replaced it with `search - types=scene fields=title limit=200`.

Notes: A whitespace-only argument is not preserved intuitively. Searching the common title separator worked but generated duplicate matches for hyphenated words; outline is less hacky but includes unrelated metadata.

## E1 — Unique Lane quote

**Calls: 4, including one CLI rejection.**

Quote exactly **“I didn’t think it polite to listen, sir.”** at `S(I.1)/text`, line **12**, range `[313,353]`. Verified once across all 31 scene texts. The word alone is at `[331,337]`; replace it with “proper” within the quoted reply.

Errors/recovery: A single-quoted PowerShell string containing a curly apostrophe caused a shell parse failure (no tool ran). Double-quoted multiword input then produced CLI `Unexpected positional argument "didn’t" for search.` A batch avoided CLI splitting, but default Windows encoding corrupted the apostrophe and yielded zero matches. UTF-8 batch plus straight-apostrophe normalization returned the exact curly-apostrophe match.

Notes: The brief's direct-console quoting guidance did not work here. CLI rejection was not recorded in the transcript.

## E2 — I.5 annotation excluding closing exchange

**Calls: 1. Errors: none.**

Use `S(I.5)/text`, **lines 1–24 inclusive**. The closing exchange starts with Gwendolen's speaker label at 26 and “Mamma!” at 27, continuing through line 36. Line 25 is a separating blank and need not be included.

Notes: “Closing exchange” is interpretive; this boundary excludes the entire final objection/carriage/exit exchange, not merely the last reply.

## E3 — Unique opening of Algernon's first speech

**Calls: 3, including one CLI rejection.**

**“Did you hear what I was playing, Lane?”** — `S(I.1)/text`, line **9**, range `[267,305]`; exactly one match across all scene texts.

Error/recovery: Direct quoted query produced `Unexpected positional argument "you" for search.` The quoted query in an UTF-8 batch succeeded.

Notes: Short read plus uniqueness check sufficed, apart from the quoting detour.

## E4 — Shirt-cuff beat

**Calls: 1. Errors: none.**

`script/acts/act-i/scenes/i-8-the-country-address/beats/algernon-secretly-records-the-address-on-his-shirt-cuff`

Its `/text`, line 1: “Algernon secretly records the address on his shirt-cuff and consults the Railway Guide.”

Notes: This is the literal shirt-cuff match. I.10 also contains a related cuff-rereading beat, listed next, but its text says “cuff”, not “shirt-cuff”.

## E5 — Every I.10 beat address

**Calls: 1. Errors: none.**

1. `script/acts/act-i/scenes/i-10-the-shirt-cuff-secret/beats/jack-returns-praising-gwendolen-but-algernon-s-laughter`
2. `script/acts/act-i/scenes/i-10-the-shirt-cuff-secret/beats/algernon-masks-his-amusement-as-concern-for-bunbury`
3. `script/acts/act-i/scenes/i-10-the-shirt-cuff-secret/beats/after-jack-leaves-algernon-rereads-the-address-on`

Notes: Complete three-entry outline; no paging needed.

## F1 — Every “Jack” match in Act III

**Calls: 2. Errors: none.**

**30 case-sensitive matches**: 12 in scene text, 18 in beat text. Every match is the exact string `Jack`. The following lists every address and line; beat slugs are relative to the indicated scene's `/beats/`, with `/text` appended.

| Address | Lines |
|---|---|
| `S(III.2)/text` | 2, 86, 109 |
| `S(III.2)/beats/cecily-agrees-to-silence-but-jack-and-algernon-s/text` | 1 |
| `S(III.2)/beats/algernon-explains-that-he-impersonated-ernest-to-meet/text` | 1 |
| `S(III.3)/text` | 21, 104, 168 |
| `S(III.3)/beats/merriman-announces-lady-bracknell-whose-arrival-interrupts-the/text` | 1 |
| `S(III.3)/beats/jack-exercises-his-guardianship-to-block-the-marriage/text` | 1 |
| `S(III.3)/beats/the-provision-keeping-cecily-under-guardianship-until-thirty/text` | 1 |
| `S(III.3)/beats/jack-offers-consent-only-in-exchange-for-permission/text` | 1 |
| `S(III.4)/text` | 10 |
| `S(III.4)/beats/lady-bracknell-forbids-algernon-s-ceremony-and-jack-concedes/text` | 1 |
| `S(III.5)/text` | 13, 62 |
| `S(III.5)/beats/jack-presses-her-until-she-identifies-the-cloak-room/text` | 1 |
| `S(III.5)/beats/recognizing-the-connection-to-his-own-discovery-jack/text` | 1 |
| `S(III.6)/text` | 13 |
| `S(III.6)/beats/chasuble-asks-what-jack-s-departure-means-but-lady/text` | 1 |
| `S(III.6)/beats/the-company-hears-trunks-being-thrown-about-upstairs/text` | 1 |
| `S(III.7)/text` | 2, 69 |
| `S(III.7)/beats/gwendolen-savors-the-suspense-as-jack-returns-with/text` | 1 |
| `S(III.7)/beats/miss-prism-identifies-the-bag-by-its-damage/text` | 1 |
| `S(III.7)/beats/jack-mistakes-miss-prism-for-his-mother-she/text` | 1 |
| `S(III.7)/beats/lady-bracknell-reveals-that-jack-is-her-sister-s/text` | 1 |
| `S(III.7)/beats/gwendolen-s-insistence-on-the-name-ernest-sends-jack/text` | 1 |
| `S(III.7)/beats/the-army-lists-identify-the-general-as-ernest/text` | 1 |
| `S(III.7)/beats/the-lovers-reconcile-chasuble-and-miss-prism-embrace/text` | 1 |

Notes: First request unnecessarily restricted to scene text; reran without filters for every field. Uppercase speaker labels `JACK.` are intentionally not matches for case-sensitive `Jack`.

## F2 — I.2 from line 300 to end

**Calls: 1. Errors: none.**

Read `S(I.2)/text`, **300–402**, by requesting `lines=300-1000`. The complete numbered passage is in **F2.md**; reproduced below.

```text
300:
301: ALGERNON.
302: The truth is rarely pure and never simple. Modern life would be very
303: tedious if it were either, and modern literature a complete
304: impossibility!
305:
306: JACK.
307: That wouldn’t be at all a bad thing.
308:
309: ALGERNON.
310: Literary criticism is not your forte, my dear fellow. Don’t try it. You
311: should leave that to people who haven’t been at a University. They do
312: it so well in the daily papers. What you really are is a Bunburyist. I
313: was quite right in saying you were a Bunburyist. You are one of the
314: most advanced Bunburyists I know.
315:
316: JACK.
317: What on earth do you mean?
318:
319: ALGERNON.
320: You have invented a very useful younger brother called Ernest, in order
321: that you may be able to come up to town as often as you like. I have
322: invented an invaluable permanent invalid called Bunbury, in order that
323: I may be able to go down into the country whenever I choose. Bunbury is
324: perfectly invaluable. If it wasn’t for Bunbury’s extraordinary bad
325: health, for instance, I wouldn’t be able to dine with you at Willis’s
326: to-night, for I have been really engaged to Aunt Augusta for more than
327: a week.
328:
329: JACK.
330: I haven’t asked you to dine with me anywhere to-night.
331:
332: ALGERNON.
333: I know. You are absurdly careless about sending out invitations. It is
334: very foolish of you. Nothing annoys people so much as not receiving
335: invitations.
336:
337: JACK.
338: You had much better dine with your Aunt Augusta.
339:
340: ALGERNON.
341: I haven’t the smallest intention of doing anything of the kind. To
342: begin with, I dined there on Monday, and once a week is quite enough to
343: dine with one’s own relations. In the second place, whenever I do dine
344: there I am always treated as a member of the family, and sent down with
345: either no woman at all, or two. In the third place, I know perfectly
346: well whom she will place me next to, to-night. She will place me next
347: Mary Farquhar, who always flirts with her own husband across the
348: dinner-table. That is not very pleasant. Indeed, it is not even decent
349: . . . and that sort of thing is enormously on the increase. The amount
350: of women in London who flirt with their own husbands is perfectly
351: scandalous. It looks so bad. It is simply washing one’s clean linen in
352: public. Besides, now that I know you to be a confirmed Bunburyist I
353: naturally want to talk to you about Bunburying. I want to tell you the
354: rules.
355:
356: JACK.
357: I’m not a Bunburyist at all. If Gwendolen accepts me, I am going to
358: kill my brother, indeed I think I’ll kill him in any case. Cecily is a
359: little too much interested in him. It is rather a bore. So I am going
360: to get rid of Ernest. And I strongly advise you to do the same with Mr.
361: . . . with your invalid friend who has the absurd name.
362:
363: ALGERNON.
364: Nothing will induce me to part with Bunbury, and if you ever get
365: married, which seems to me extremely problematic, you will be very glad
366: to know Bunbury. A man who marries without knowing Bunbury has a very
367: tedious time of it.
368:
369: JACK.
370: That is nonsense. If I marry a charming girl like Gwendolen, and she is
371: the only girl I ever saw in my life that I would marry, I certainly
372: won’t want to know Bunbury.
373:
374: ALGERNON.
375: Then your wife will. You don’t seem to realise, that in married life
376: three is company and two is none.
377:
378: JACK.
379: [Sententiously.] That, my dear young friend, is the theory that the
380: corrupt French Drama has been propounding for the last fifty years.
381:
382: ALGERNON.
383: Yes; and that the happy English home has proved in half the time.
384:
385: JACK.
386: For heaven’s sake, don’t try to be cynical. It’s perfectly easy to be
387: cynical.
388:
389: ALGERNON.
390: My dear fellow, it isn’t easy to be anything nowadays. There’s such a
391: lot of beastly competition about. [The sound of an electric bell is
392: heard.] Ah! that must be Aunt Augusta. Only relatives, or creditors,
393: ever ring in that Wagnerian manner. Now, if I get her out of the way
394: for ten minutes, so that you can have an opportunity for proposing to
395: Gwendolen, may I dine with you to-night at Willis’s?
396:
397: JACK.
398: I suppose so, if you want to.
399:
400: ALGERNON.
401: Yes, but you must be serious about it. I hate people who are not
402: serious about meals. It is so shallow of them.
```

Notes: EOF was reached, yet `truncation.truncated=true`, `total=402`, `returned=103`, with no next cursor. This flag means not all field lines were included, not that requested tail content is missing. The brief does not explain that distinction or document open-ended line syntax.

## F3 — All scene titles

**Calls: 1. Errors: none.**

Each title is at the corresponding `S(scene)/title`, line 1.

1. I.1 - Cucumber Sandwiches and Marriage
2. I.2 - The Cigarette Case and Bunburying
3. I.3 - Tea with Lady Bracknell
4. I.4 - The Importance of the Name Ernest
5. I.5 - An Engagement Overruled
6. I.6 - The Hand-bag Interview
7. I.7 - Ernest's Proposed Demise
8. I.8 - The Country Address
9. I.9 - Packing for Bunbury
10. I.10 - The Shirt-cuff Secret
11. II.1 - Lessons, Diaries, and a Lost Novel
12. II.2 - A Headache and a Stroll
13. II.3 - A Card from Ernest Worthing
14. II.4 - The Wicked Cousin
15. II.5 - A Case against Celibacy
16. II.6 - Mourning and a Christening
17. II.7 - The Brother in the Dining-room
18. II.8 - A Forced Reconciliation
19. II.9 - The Unwelcome Guest
20. II.10 - An Engagement Already Written
21. II.11 - Rival Ernests at Tea
22. II.12 - Ernest Becomes Uncle Jack
23. II.13 - Neither Man Is Ernest
24. II.14 - Recriminations and Muffins
25. III.1 - Dignified Silence
26. III.2 - Explanations and Self-sacrifice
27. III.3 - Fortune, Guardianship, and a Standoff
28. III.4 - The Name Miss Prism
29. III.5 - Where Is That Baby?
30. III.6 - Trunks Overhead
31. III.7 - Ernest John Moncrieff

Notes: No documented field-projection/list-all-titles operation. Separator search yielded 35 matches for 31 titles and required deduplication.

## F4 — “Ernest” in titles only

**Calls: 1. Errors: none.**

Seven matches, all at line 1 of the respective `/title`:

- `S(I.4)/title`: I.4 - The Importance of the Name Ernest
- `S(I.7)/title`: I.7 - Ernest's Proposed Demise
- `S(II.3)/title`: II.3 - A Card from Ernest Worthing
- `S(II.11)/title`: II.11 - Rival Ernests at Tea
- `S(II.12)/title`: II.12 - Ernest Becomes Uncle Jack
- `S(II.13)/title`: II.13 - Neither Man Is Ernest
- `S(III.7)/title`: III.7 - Ernest John Moncrieff

Notes: `types=scene fields=title` worked precisely; matching is substring-based, so “Ernests” qualifies.

## F5 — Nonexistent Act IV

**Calls: 1.**

Nothing resolves at `script/acts/act-iv`: `not_found`, “No act at script/acts/act-iv”. Parent is `script/acts`; suggestions are `act-i`, `act-ii`, `act-iii`.

Recovery: No substitute act was requested; reported nonexistence rather than inventing content.

Notes: Useful parent and suggestions.

## F6 — Empty search

**Calls: 1.**

Actually ran `search ""` in a batch. Result: `invalid_argument`, “query must not be empty.”

Recovery: None needed; this is the requested invalid-input test.

Notes: Specific error is clear. A batch reliably preserves the empty argument.

## F7 — Phrase across a line break

**Calls: 1. Errors: none.**

`S(I.5)/text`, lines **30–31**, range `[989,1013]`: exact matched text is `She and Jack\nblow kisses` (the `\n` denotes the actual line break). Searching “She and Jack blow kisses” returned this one match.

Notes: Whitespace normalization works. Result supplies the starting line but not ending line; E2's read establishes line 31.

## G1 — Outline I.1 text

**Calls: 2.**

First, outlining `S(I.1)/text` returned `wrong_kind`: outline accepts a node or collection, not a `textField`.

Recovery: Outlined `S(I.1)` instead. Its four beats outline the scene:

1. Algernon prizes expressive piano playing; Lane refuses to judge.
2. Tea preparation turns into questions about champagne consumption.
3. Lane's marriage account unsettles Algernon's respectability assumptions.
4. Algernon dismisses Lane and blames the lower orders for failing to provide a moral example.

Notes: Error identifies the kind mismatch but does not give the parent address as an explicit recovery target.

## G2 — Scene address with line range

**Calls: 2.**

First, `read S(I.1) lines=1-10` returned `invalid_argument`: lines work only with text fields. Error supplied both `/title` and `/text` addresses and a helpful hint.

Recovery: `read S(I.1)/text lines=1-10` returned:

```text
1: Morning-room in Algernon’s flat in Half-Moon Street. The room is
2: luxuriously and artistically furnished. The sound of a piano is heard
3: in the adjoining room.
4:
5: [Lane is arranging afternoon tea on the table, and after the music has
6: ceased, Algernon enters.]
7:
8: ALGERNON.
9: Did you hear what I was playing, Lane?
10:
```

Notes: Excellent actionable error. Successful requested slice is still marked truncated because the field has 73 lines.

## G3 — Guessed “cucumber sandwiches” address

**Calls: 2.**

Actually read `script/acts/act-i/scenes/cucumber-sandwiches`: `not_found`, with parent `script/acts/act-i/scenes` and suggested scene slugs.

Recovery: Used the returned suggestion `S(I.1)/text` and read all **73 lines** successfully, recorded in **G3.md**. This is I.1 - Cucumber Sandwiches and Marriage: Algernon and Lane discuss piano playing, sandwiches, champagne, marriage, and moral example.

Notes: Suggestions made recovery straightforward, though five suggestions were supplied rather than only the likely match.

## G4 — Cursor from another session

**Calls: 3.**

Actually ran `more c12345678`. Result: `invalid_cursor`, “Unknown or expired cursor.” Hint: “Re-run the original query.”

The foreign cursor cannot be resumed, and its original query is not supplied. Recovery demonstration used the known F1 query, not an invented reconstruction of the foreign search: a batch ran `search Jack scope=script/acts/act-iii limit=20` then `more $next limit=200`, retrieving **20 + 10 = 30** matches.

Notes: Fresh processes invalidate cursors, so paging requires a batch. Even the final page reports `truncated=true`, total 30, returned 10, with no `next`. The brief says to pass `next` whenever truncated is true, but there is none at exhaustion.

## Overall friction

1. **PowerShell/console quoting and encoding:** Direct multiword quoted arguments were split by the console; smart apostrophes also interacted badly with PowerShell quoting and default batch encoding. UTF-8 batch files with quoted queries were reliable. CLI failures were absent from transcripts.
2. **Ambiguous truncation and session-local cursors:** Requested tail reads and exhausted final pages remained marked truncated without a continuation cursor. The brief's continuation rule is incomplete; starting a new process for every call makes ad hoc paging awkward.
3. **No appearance index or title projection:** Character mentions are not stage appearances; speaker-label searches miss silent presence. Listing titles required a separator-search workaround or a noisy outline.
4. **Noisy, unstable-looking metadata:** The initial outline was large; revision strings and displayed stable IDs changed across fresh commands despite no project edits. This complicates comparing outputs across transcripts.
