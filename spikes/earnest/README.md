# The Importance of Being Earnest

[project.json](./project.json) is a `Project` conforming to
[types.ts](./types.ts). Only `script` is populated; `transcript`, `fragments`,
and `annotations` are empty arrays, and the optional `treatment` is omitted.

The script contains the title, subtitle, author, nine named characters, and
three acts divided into the 31 French scenes listed in
[French_Scenes.csv](./French_Scenes.csv): 10 in Act I, 14 in Act II, and 7 in
Act III. Scene titles retain the CSV identifiers and add descriptive headings.
These are the CSV's grouped entrance/exit divisions, not a new subdivision at
every servant entrance or exit. Each scene's `beats` contains several editorial
summaries of its dramatic progression, not quotations or additional dialogue.
Character descriptions are also editorial.

## Alternative file-layout mockups

Two complete, static representations of the same project are available for
inspection:

- [One structural JSON with external text](./mockups/structural-json/README.md):
  start at its [project.json](./mockups/structural-json/project.json).
- [Scene-centered packages](./mockups/scene-packages/README.md):
  start at its [project.json](./mockups/scene-packages/project.json), or compare
  the first scene's
  [metadata](./mockups/scene-packages/script/scenes/cucumber-sandwiches-and-marriage/content.json)
  and [text](./mockups/scene-packages/script/scenes/cucumber-sandwiches-and-marriage/draft.txt).

Both preserve all content and order, add the same stable identities, and
keep the non-script arrays empty. They illustrate packaging only; no editing
or merge spike is implemented, and the original project and types are unchanged.
Each mockup's README explains its reference syntax and tradeoffs.

## Text and boundaries

Scene `text` is taken from
[the_importance_of_being_earnest.txt](./the_importance_of_being_earnest.txt),
preserving spelling, punctuation, speaker labels, line wrapping, and stage
directions. Line endings are normalized to LF and outer blank lines are
trimmed. Joining an act's scene texts with a blank line reconstructs its
complete source text, from its setting through `ACT DROP` or `TABLEAU`.
Act headings are represented by `Act.title` rather than duplicated in scene
text. Front matter, the original production cast, and the Gutenberg license
are not part of the script text; the supplied source file is retained.

The CSV line ranges are used with these adjustments (1-based source lines):

| Scene | CSV start | Text start | Reason |
| --- | ---: | ---: | --- |
| I.3 | 562 | 560 | Include Lane's entrance before his announcement. |
| I.8 | 1263 | 1261 | Include Lane's entrance before his announcement. |
| I.10 | 1384 | 1382 | Include Jack's entrance and Lane's exit. |
| II.1 | 1423 | 1418 | Include the act's garden setting. |
| III.1 | 3106 | 3104 | Include the act's room setting. |
| III.2 | 3133 | 3132 | Keep Cecily's speaker cue with her speech and the men's entrance. |
| III.3 | 3249 | 3245 | Keep Merriman's entrance, speaker cue, and announcement together. |
| III.7 | 3745 | 3743 | Keep Gwendolen's speech and Jack's wrapped entrance direction together. |

Each scene runs to just before the next scene's adjusted start; final scenes
end at source lines 1408, 3095, and 3914 respectively. This also retains the
blank line omitted between CSV scenes II.13 and II.14. Entrances embedded
inside a preceding speech (such as Lady Bracknell's arrival before I.5) stay
with that complete speech rather than being split or rewritten.