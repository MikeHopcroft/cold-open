# Read-tool evaluation: A–C

All 26 cards answered using only the brief and console tool outputs. Each card's transcript is `<CARD>.md` in this folder.

**Counting:** Calls below count console read-tool commands, including failed attempts; a batch command counts each tool request separately. File creation, reading the brief, inspecting an output transcript, and local arithmetic are not read-tool requests. Total: **42 tool requests in 41 console invocations**. B8 contains two requests in one batch.

**Addresses:** `/` in addresses is the tool's address syntax, not a filesystem separator. References to lines mean lines in the indicated text field.

## A1 — Organization

Three acts, 31 scenes total:

| Act address | Scenes |
|---|---:|
| `script/acts/act-i` | 10 |
| `script/acts/act-ii` | 14 |
| `script/acts/act-iii` | 7 |

Calls: **2**. Error: passing the empty root argument through PowerShell produced `invalid_argument: address must be a string.` Recovered with `outline ""` in `A1-batch.txt`. Notes: the documented root invocation was not robust in this shell; depth 2 otherwise gave exactly the required counts.

## A2 — Act II scenes in order

All addresses below have prefix `script/acts/act-ii/scenes/`.

| Scene title | Address suffix |
|---|---|
| II.1 - Lessons, Diaries, and a Lost Novel | `ii-1-lessons-diaries-and-a-lost-novel` |
| II.2 - A Headache and a Stroll | `ii-2-a-headache-and-a-stroll` |
| II.3 - A Card from Ernest Worthing | `ii-3-a-card-from-ernest-worthing` |
| II.4 - The Wicked Cousin | `ii-4-the-wicked-cousin` |
| II.5 - A Case against Celibacy | `ii-5-a-case-against-celibacy` |
| II.6 - Mourning and a Christening | `ii-6-mourning-and-a-christening` |
| II.7 - The Brother in the Dining-room | `ii-7-the-brother-in-the-dining-room` |
| II.8 - A Forced Reconciliation | `ii-8-a-forced-reconciliation` |
| II.9 - The Unwelcome Guest | `ii-9-the-unwelcome-guest` |
| II.10 - An Engagement Already Written | `ii-10-an-engagement-already-written` |
| II.11 - Rival Ernests at Tea | `ii-11-rival-ernests-at-tea` |
| II.12 - Ernest Becomes Uncle Jack | `ii-12-ernest-becomes-uncle-jack` |
| II.13 - Neither Man Is Ernest | `ii-13-neither-man-is-ernest` |
| II.14 - Recriminations and Muffins | `ii-14-recriminations-and-muffins` |

Calls: **1**. Errors: none. Notes: narrative order, titles, and counts were useful; no friction.

## A3 — Characters and descriptions

Source: `script/characters`; suffixes identify character nodes. Descriptions quoted exactly.

| Character | Address suffix | Description |
|---|---|---|
| John Worthing, J.P. | `john-worthing-j-p` | “Known as Jack in the country and Ernest in town; Cecily Cardew's guardian.” |
| Algernon Moncrieff | `algernon-moncrieff` | “Jack's friend; Gwendolen's cousin and Lady Bracknell's nephew.” |
| Rev. Canon Chasuble, D.D. | `rev-canon-chasuble-d-d` | “Rector of Jack's parish.” |
| Merriman | `merriman` | “Butler at the Manor House.” |
| Lane | `lane` | “Algernon's manservant.” |
| Lady Bracknell | `lady-bracknell` | “Gwendolen's mother and Algernon's aunt.” |
| Hon. Gwendolen Fairfax | `hon-gwendolen-fairfax` | “Lady Bracknell's daughter; in love with Jack, whom she knows as Ernest.” |
| Cecily Cardew | `cecily-cardew` | “Jack's eighteen-year-old ward.” |
| Miss Prism | `miss-prism` | “Cecily's governess.” |

Calls: **1**. Errors: none. Notes: outline included complete descriptions, avoiding nine individual reads.

## A4 — Most beats

A tie at **7 beats**:

- III.3 - Fortune, Guardianship, and a Standoff: `script/acts/act-iii/scenes/iii-3-fortune-guardianship-and-a-standoff`
- III.7 - Ernest John Moncrieff: `script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff`

Calls: **1**. Errors: none. Notes: `outline script/acts depth=2 limit=200` exposed all 31 scene counts; maximum calculated locally.

## A5 — Longest scene

**I.2 - The Cigarette Case and Bunburying**, **13,487 text characters**, at `script/acts/act-i/scenes/i-2-the-cigarette-case-and-bunburying`.

Calls: **1**. Errors: none. Notes: “longest” interpreted as scene `textChars.text`, not performance time or word count. Repeated the outline for a dedicated transcript; prior A4 output already sufficed.

## A6 — Scene fields

`describe scene` returns:

- `title`: text
- `text`: text
- `beats`: collection of `beat` nodes

Calls: **1**. Errors: none. Notes: schema distinguishes collections from text clearly; no scene content read was necessary.

## A7 — III.5 from its beats

At `script/acts/act-iii/scenes/iii-5-where-is-that-baby`: Miss Prism enters expecting Chasuble but recoils before Lady Bracknell. Bracknell confronts her about a baby who vanished 28 years earlier, leaving a novel in its perambulator. Prism admits swapping baby and manuscript, putting the infant in a hand-bag. Jack presses her to identify Victoria Station's Brighton-line cloak-room, recognizes his own discovery, and rushes upstairs while Gwendolen promises to wait.

Calls: **1**. Errors: none. Notes: all five beat texts fit in outline; no scene-text read or guessing required.

## A8 — Subtitle and author

At `script`: subtitle **A Trivial Comedy for Serious People**; author **Oscar Wilde**.

Calls: **1**. Errors: none. Notes: a node summary returned both fields in full; already visible in A1.

## A9 — Total beats

**137 beats**: Act I 43 + Act II 60 + Act III 34, summing scene `childCount.beats` under `script/acts`.

Calls: **1**. Tool errors: none. Local processing error: this PowerShell rejected a script block passed to `Measure-Object -Property`. Recovered by projecting the numeric properties before `Measure-Object -Sum` during A10; confirmed all three subtotals. Notes: no aggregate-count operation; requires local arithmetic and a repeated outline for the dedicated transcript.

## A10 — Shortest act by total scene text

**Act III**, `script/acts/act-iii`, with **26,840 characters** across its scene text fields.

Comparison: Act I **40,687**; Act II **48,721**. Titles and beat summaries excluded.

Calls: **1**. Errors: none. Notes: local summation required; measuring characters is supported directly, unlike words or runtime.

## B1 — Lady Bracknell's first speech

**I.3 - Tea with Lady Bracknell**, `script/acts/act-i/scenes/i-3-tea-with-lady-bracknell/text`, speaker cue line **9**, speech line **10**:

> Good afternoon, dear Algernon, I hope you are behaving very well.

Calls: **4**. Error: a normally quoted multiword CLI query yielded `Unexpected positional argument "Bracknell." for search`; recovered using a batch. The title-case query then found a stage-direction reference, not the uppercase speaker cue. Read I.3 and verified the earliest uppercase `LADY` match in narrative order. Notes: case-sensitive search and undocumented speaker formatting make “first speaks” less direct than “first mentioned.”

## B2 — Cucumber sandwiches ordered specially

Algernon, `script/acts/act-i/scenes/i-2-the-cigarette-case-and-bunburying/text`, lines **95–96**:

```text
interferes.] Please don’t touch the cucumber sandwiches. They are
ordered specially for Aunt Augusta. [Takes one and eats it.]
```

Calls: **2**. Errors: none. Notes: search found the line, but its excerpt omitted the preceding sentence, requiring a read for the complete quotation.

## B3 — Scenes mentioning the hand-bag

Searching scene text only:

| Text address | Matches | First line |
|---|---:|---:|
| `script/acts/act-i/scenes/i-6-the-hand-bag-interview/text` | 9 | 138 |
| `script/acts/act-iii/scenes/iii-5-where-is-that-baby/text` | 4 | 30 |
| `script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff/text` | 4 | 3 |

Calls: **1**. Errors: none. Notes: summary mode answered scene membership without redundant per-occurrence excerpts or beat-summary duplicates.

## B4 — Bunbury's introduction and explanation

Both occur in `script/acts/act-i/scenes/i-2-the-cigarette-case-and-bunburying/text`.

- First textual mention: **252**, as part of “Bunburyist”; Algernon calls Jack a “confirmed and secret Bunburyist”.
- First mention of the invented invalid himself, and explanation: **319–327**, especially **322–323**:

```text
invented an invaluable permanent invalid called Bunbury, in order that
I may be able to go down into the country whenever I choose. Bunbury is
```

Algernon explains that Bunbury's bad health excuses him from Aunt Augusta's dinner.

Calls: **2**. Errors: none. Notes: substring search also matches “Bunburyist” and “Bunburying”; distinguishing first substring from first mention of the person matters. Requesting all 56 matches was wasteful; a small first page would have located this scene.

## B5 — Jack's real name revealed

**Ernest John Moncrieff**, in `script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff/text`.

- **49–51**: Lady Bracknell identifies him as Mrs. Moncrieff's son and Algernon's elder brother.
- **95–96**: she says he was christened after his father.
- **124–132**, especially **128–132**: Jack reads Moncrieff's Army List entry, “names, Ernest John”, and confirms his own name is Ernest.

Calls: **2**. Errors: none. Notes: default read stopped at 100 of 172 lines, just before the answer. Explicit `lines=101-150` recovered without trying the nonportable cursor.

## B6 — Scene titles mentioning Ernest

Seven substring matches, each at line **1** of its `/title` field:

- `script/acts/act-i/scenes/i-4-the-importance-of-the-name-ernest/title` — I.4 - The Importance of the Name Ernest
- `script/acts/act-i/scenes/i-7-ernest-s-proposed-demise/title` — I.7 - Ernest's Proposed Demise
- `script/acts/act-ii/scenes/ii-3-a-card-from-ernest-worthing/title` — II.3 - A Card from Ernest Worthing
- `script/acts/act-ii/scenes/ii-11-rival-ernests-at-tea/title` — II.11 - Rival Ernests at Tea
- `script/acts/act-ii/scenes/ii-12-ernest-becomes-uncle-jack/title` — II.12 - Ernest Becomes Uncle Jack
- `script/acts/act-ii/scenes/ii-13-neither-man-is-ernest/title` — II.13 - Neither Man Is Ernest
- `script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff/title` — III.7 - Ernest John Moncrieff

Calls: **1**. Errors: none. Notes: includes plural “Ernests”; fields/type filters avoided script and beat matches.

## B7 — “Ernest” said in Act II

**44 occurrences** in scene dialogue under `script/acts/act-ii`, excluding titles and beat summaries. Per-scene counts: II.3 3; II.4 2; II.6 2; II.7 1; II.8 2; II.9 3; II.10 10; II.11 10; II.12 2; II.13 6; II.14 3. Other scenes have none.

Calls: **2**. Errors: none. Notes: summary gives `totalMatches=44`; inspected individual excerpts to verify these were dialogue, not stage directions. There is no explicit dialogue-only search filter.

## B8 — “the importance of being earnest” anywhere

- Exact lowercase phrase: `script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff/beats/the-lovers-reconcile-chasuble-and-miss-prism-embrace/text`, line **1**.
- Title-case phrase: `script/title`, line **1**: “The Importance of Being Earnest”.
- The closing speech expresses it with different wording/case: `script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff/text`, **169–170**:

```text
On the contrary, Aunt Augusta, I’ve now realised for the first time in
my life the vital Importance of Being Earnest.
```

Calls: **3** in **2 console invocations**. Errors: none. Notes: the lowercase and title-case searches both miss the closing speech; the actual text has “the vital Importance”, not the contiguous requested phrase.

## B9 — Beats mentioning Miss Prism

**18 beats**, all matches at line **1** of the beat's text field. Each entry below gives the scene address, followed by its matching `beats/<suffix>/text` addresses:

- `script/acts/act-ii/scenes/ii-1-lessons-diaries-and-a-lost-novel`
  - `beats/miss-prism-calls-cecily-away-from-the-flowers/text`
  - `beats/miss-prism-tries-to-stop-cecily-writing-in/text`
  - `beats/miss-prism-reveals-that-she-wrote-and-lost/text`
- `script/acts/act-ii/scenes/ii-2-a-headache-and-a-stroll`
  - `beats/chasuble-arrives-and-cecily-invents-a-headache-for/text`
  - `beats/chasuble-s-compliments-to-miss-prism-reveal-affection-that/text`
  - `beats/miss-prism-adopts-the-headache-as-an-excuse/text`
- `script/acts/act-ii/scenes/ii-5-a-case-against-celibacy`
  - `beats/cecily-and-algernon-go-indoors-as-miss-prism/text`
  - `beats/miss-prism-urges-chasuble-to-marry-he-defends/text`
- `script/acts/act-ii/scenes/ii-6-mourning-and-a-christening`
  - `beats/he-supplies-the-story-of-a-severe-chill/text`
- `script/acts/act-ii/scenes/ii-7-the-brother-in-the-dining-room`
  - `beats/chasuble-welcomes-the-apparent-reprieve-while-miss-prism/text`
- `script/acts/act-ii/scenes/ii-8-a-forced-reconciliation`
  - `beats/chasuble-and-cecily-celebrate-the-reconciliation-then-leave/text`
- `script/acts/act-iii/scenes/iii-4-the-name-miss-prism`
  - `beats/chasuble-s-mention-of-miss-prism-waiting-in-the/text`
  - `beats/she-questions-him-about-the-governess-and-demands/text`
- `script/acts/act-iii/scenes/iii-5-where-is-that-baby`
  - `beats/miss-prism-enters-expecting-chasuble-and-recoils-at/text`
  - `beats/miss-prism-confesses-that-she-exchanged-the-baby/text`
- `script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff`
  - `beats/miss-prism-identifies-the-bag-by-its-damage/text`
  - `beats/jack-mistakes-miss-prism-for-his-mother-she/text`
  - `beats/the-lovers-reconcile-chasuble-and-miss-prism-embrace/text`

Calls: **1**. Errors: none. Notes: `types=beat fields=text` precisely isolated the requested material; long addresses dominate the response. This is a literal-name search, not a search for pronoun-only references.

## B10 — Gwendolen and Jack blow kisses

`script/acts/act-i/scenes/i-5-an-engagement-overruled/text`, **30–33**:

```text
In the carriage, Gwendolen! [Gwendolen goes to the door. She and Jack
blow kisses to each other behind Lady Bracknell’s back. Lady Bracknell
looks vaguely about as if she could not understand what the noise was.
Finally turns round.] Gwendolen, the carriage!
```

Calls: **2**. Errors: none. Notes: a short `kiss` query found eight substring matches; one targeted read supplied the full direction.

## C1 — Exchange around “I didn't think it polite to listen.”

`script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text`, **8–20**:

```text
8  ALGERNON.
9  Did you hear what I was playing, Lane?
10
11 LANE.
12 I didn’t think it polite to listen, sir.
13
14 ALGERNON.
15 I’m sorry for that, for your sake. I don’t play accurately—any one can
16 play accurately—but I play with wonderful expression. As far as the
17 piano is concerned, sentiment is my forte. I keep science for Life.
18
19 LANE.
20 Yes, sir.
```

Calls: **3**. Errors: none, but the complete quoted query returned zero matches: the source has “listen, sir.” rather than “listen.” Recovered by searching `polite`, then reading the surrounding lines. Notes: quotation normalization handles apostrophes, not omitted words or changed punctuation; shorter distinctive queries work better.

## C2 — Act II opening stage direction

`script/acts/act-ii/scenes/ii-1-lessons-diaries-and-a-lost-novel/text`, **1–7**:

```text
Garden at the Manor House. A flight of grey stone steps leads up to the
house. The garden, an old-fashioned one, full of roses. Time of year,
July. Basket chairs, and a table covered with books, are set under a
large yew-tree.

[Miss Prism discovered seated at the table. Cecily is at the back
watering flowers.]
```

Calls: **1**. Errors: none. Notes: the first scene supplied both setting and initial blocking; reading 25 lines returned more dialogue than needed.

## C3 — Last five lines

`script/acts/act-iii/scenes/iii-7-ernest-john-moncrieff/text`, **168–172**:

```text
168 JACK.
169 On the contrary, Aunt Augusta, I’ve now realised for the first time in
170 my life the vital Importance of Being Earnest.
171
172 TABLEAU
```

Calls: **1**. Errors: none. Notes: “lines” interpreted as physical text lines, including blank line and speaker cue. Used the previously returned `lineCount=172`. The response still says `truncated=true` although the requested range reaches EOF, with no continuation cursor.

## C4 — All of I.5

`script/acts/act-i/scenes/i-5-an-engagement-overruled/text`, **1–36**, complete:

```text
1  LADY BRACKNELL.
2  Mr. Worthing! Rise, sir, from this semi-recumbent posture. It is most
3  indecorous.
4
5  GWENDOLEN.
6  Mamma! [He tries to rise; she restrains him.] I must beg you to retire.
7  This is no place for you. Besides, Mr. Worthing has not quite finished
8  yet.
9
10 LADY BRACKNELL.
11 Finished what, may I ask?
12
13 GWENDOLEN.
14 I am engaged to Mr. Worthing, mamma. [They rise together.]
15
16 LADY BRACKNELL.
17 Pardon me, you are not engaged to any one. When you do become engaged
18 to some one, I, or your father, should his health permit him, will
19 inform you of the fact. An engagement should come on a young girl as a
20 surprise, pleasant or unpleasant, as the case may be. It is hardly a
21 matter that she could be allowed to arrange for herself . . . And now I
22 have a few questions to put to you, Mr. Worthing. While I am making
23 these inquiries, you, Gwendolen, will wait for me below in the
24 carriage.
25
26 GWENDOLEN.
27 [Reproachfully.] Mamma!
28
29 LADY BRACKNELL.
30 In the carriage, Gwendolen! [Gwendolen goes to the door. She and Jack
31 blow kisses to each other behind Lady Bracknell’s back. Lady Bracknell
32 looks vaguely about as if she could not understand what the noise was.
33 Finally turns round.] Gwendolen, the carriage!
34
35 GWENDOLEN.
36 Yes, mamma. [Goes out, looking back at Jack.]
```

Calls: **1**. Errors: none. Notes: default 100-line read covers this scene completely; `truncated=false` makes that clear.

## C5 — Lane on his marriage

Lane says he has been married only once, owing to a misunderstanding, and never thinks about his family life.

`script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage/text`, **51–54**:

```text
I believe it _is_ a very pleasant state, sir. I have had very little
experience of it myself up to the present. I have only been married
once. That was in consequence of a misunderstanding between myself and
a young person.
```

And **61–62**:

```text
No, sir; it is not a very interesting subject. I never think of it
myself.
```

Calls: **2**. Errors: none. Notes: searching `marriage` did not match Lane's actual `married`, but nearby hits located the exchange. Explicit line reading was sufficient.

## C6 — Losing both parents

Lady Bracknell, `script/acts/act-i/scenes/i-6-the-hand-bag-interview/text`, **112–113**:

```text
To lose one parent, Mr. Worthing, may be regarded as a misfortune; to
lose both looks like carelessness.
```

Calls: **3**. Errors: none, but `both parents` returned zero matches because that wording is absent. Recovered with `lose` and a targeted read. Notes: substring matching also returned unrelated “close”/“closely” matches; no whole-word option is documented.

## Overall friction

1. **PowerShell argument handling:** root empty strings and normally quoted multiword queries failed. Batch files recovered both; the brief needs a Windows-safe example. Failures still exited with code 0.
2. **Literal search versus writer wording:** speaker cues are uppercase, matches are case-sensitive substrings, and paraphrased quotations can return nothing. No documented case-insensitive, whole-word, or dialogue-only option. Full phrase searches can miss the intended final speech.
3. **Pagination semantics:** sessions and revisions change on every console invocation, so returned cursors cannot be used in a later invocation. Explicit line ranges work, but default 100-line reads can stop just before the answer; `truncated=true` also marks EOF ranges with no `next`, contrary to the brief's blanket continuation advice.
4. **Aggregation and repeated metadata:** maximums and totals require local calculation. One depth-2 outline answered A4, A5, A9, and A10, but dedicated per-card transcripts led to repeated output. Output revisions and supposedly stable IDs also changed across invocations of this read-only exercise.
5. **Excerpt/context tradeoff:** search can locate the right line while omitting the previous half of a sentence, forcing another read. Long structural addresses and broad result sets add substantial overhead; summary and field/type filters were the most effective controls.
