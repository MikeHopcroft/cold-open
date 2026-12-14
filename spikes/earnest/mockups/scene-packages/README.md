# Mockup: scene-centered packages

Start with [project.json](./project.json), follow its script reference to
[script/content.json](./script/content.json), then open
[Act I](./script/acts/act-one.json). Each act lists its scene references in
narrative order.

For a complete local authoring unit, open the first scene's
[content.json](./script/scenes/cucumber-sandwiches-and-marriage/content.json)
and [draft.txt](./script/scenes/cucumber-sandwiches-and-marriage/draft.txt).
Its title and identified beats stay together while its dialogue and stage
directions live in ordinary multiline text.

```text
project.json                       Project identity and script reference
script/
  content.json                     Script metadata and collection references
  characters.json                  Nine identified character records
  acts/
    act-one.json                   Act metadata and ordered scene references
    act-two.json
    act-three.json
  scenes/
    cucumber-sandwiches-and-marriage/
      content.json                 Scene identity, title, beats, text reference
      draft.txt                    Complete scene text
    the-cigarette-case-and-bunburying/
      content.json
      draft.txt
    ...                            31 scene packages in total
```

## Conventions

The [shared conventions](../structural-json/README.md#conventions-shared-by-both-mockups)
define `$id`, `$ref`, `$file`, array ordering, and the relationship to the
original project. These mockups use exactly the same node identities and
content, packaged differently.

`$ref` replaces the reference object with the target JSON value: for example,
the `characters` reference resolves to the array in
[characters.json](./script/characters.json). `$file` resolves to the exact
text in the referenced file. Both are relative to the containing JSON file.

## What this makes visible

There are 68 data files: 37 JSON files and 31 scene text files. Beats have
identities but no individual files. Character records share a single file.
Empty transcript, fragment, and annotation collections stay in the root
rather than introducing unused directories or storage conventions.

Scene packages live in a common collection, not beneath their current acts.
A scene move between acts would edit the two acts' reference lists while
leaving the scene package and its identity in place. A beat move would edit
the two scene metadata files while preserving the beat's identity.

Changing a title does not require renaming its folder. If a folder is renamed,
the proposed platform would update incoming paths. No rename handling,
structural diff, merge, or editing operations are implemented here.

Compared with the [single-structure mockup](../structural-json/README.md),
this layout provides smaller local editing units but requires reference
navigation to understand the full outline.
