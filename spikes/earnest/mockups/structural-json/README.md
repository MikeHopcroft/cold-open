# Mockup: one structural JSON with external scene text

Start with [project.json](./project.json). It contains the entire project
structure, with the original title, character descriptions, acts, scene
titles, and dramatic beats inline. Each scene's `text` references a plain
UTF-8 file in [texts](./texts).

For a small example, compare the first scene in
[project.json](./project.json) with its
[text file](./texts/cucumber-sandwiches-and-marriage.txt).

```text
project.json                       All structure and short fields
texts/
  cucumber-sandwiches-and-marriage.txt
  the-cigarette-case-and-bunburying.txt
  ...                              31 scene text files in total
```

## Conventions shared by both mockups

- These are alternative static representations of the complete
  [original project](../../project.json), not two parts of one project.
  Neither is an adopted storage format or an executable editing spike.
- `$id` is opaque, stable node identity. The same project, script, character,
  act, scene, or beat has the same UUIDv4 in both mockups. UUIDs do not encode
  narrative order. A copy would receive a new identity; an edit or move would
  preserve it.
- Beats have changed representation from strings to objects containing
  `$id` and `text`, so that an individual beat can retain identity without
  requiring its own file. All 137 beat texts are unchanged.
- `$file` references a UTF-8 text file. In the sibling mockup, `$ref`
  references a JSON file whose entire value replaces the reference object
  when reading the project.
- References are relative URI-style paths, resolved from the JSON file that
  contains them. Forward slashes are serialization syntax, not native
  filesystem separators. Renamed or moved files would require the
  platform's proposed link maintenance; that behavior is not implemented.
- Array order defines narrative order. File names, UUIDs, and directory
  enumeration do not. Original numbered scene titles are preserved as data,
  not used as ordering keys.
- No fractional keys, occurrence identities, type-guide files, paragraph
  splitting, or annotation anchoring are introduced by these mockups.
- `transcript`, `fragments`, and `annotations` remain empty arrays.
- The added identities, beat objects, and external references mean that the
  on-disk JSON is not directly assignable to the original
  [types.ts](../../types.ts). Resolving references, removing `$id`, and
  converting beat objects back to their text recovers the original project.

## What this makes visible

There are 32 data files: one structural JSON and 31 scene text files.
Renaming a scene, moving a beat, or regrouping scenes edits
[project.json](./project.json). Changing dialogue edits a text file.
Scenes have descriptive text filenames without act numbers, so regrouping
them does not inherently require moving files.

Compare this with the [scene-packages mockup](../scene-packages/README.md).
The structure remains together here, at the cost of a larger shared
structural editing surface.
