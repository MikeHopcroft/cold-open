# Tradeoffs

This document enumerates some design questions and ideas for a versioned, annotatable tree-like data structure where 
interior nodes are dicts of tree nodes, lists of tree nodes, and strings. The leaves of the tree are strings.
- One limited example would be a filesystem. In this case, a folder is analogous to a tree node and a text file is analogous to a string-valued leaf node.
- The filesystem example can be extended to handle arbitrary node properties and list ordering by including a _node.json file in every folder. The _node.json file would define inline string values, ordering for an optional _children collection, and perhaps indicate whether string values are inline or just references to some immutable text store.
- Another approach would be to use a database. In this case, encoding parent-child relationships with edges would require some sort of opaque ids.
- Another approach would be to use a JSON file.

The system would proviide a mechanism for attaching annotations to ranges of text in the tree.

One important scenario would be diffing versions of the tree.

## Annotations

- inline vs external
  - inline
    - Annotated regions are marked by special character sequencese embedded in the markdown files.
    - One advantage is that the annotated text is clearly visible to agents without the requirement to understand/dereference range descriptions.
    - Consider marking annotated text with HTML tags that are stripped before markdown editing. This avoids the problem of the tags conflicting with markdown source text (e.g. tag starts inside title and continues to table cell.). A drawback is that the use of HTML tags might require HTML escaping inside the markdown file (e.g. suppose the markdown file has a `<` somewhere)
    - There are two approaches to inline tags.
      - Enclosing tags. The open and close tags delineate the text that is annotated, as in <mark>annotated text</mark>. Cannot support overlapping tags, but marked text semantic is clear. Ids are not required in order to understand annotated text range. Ids might be used internally to bing UI to tags.
      - Start and stop tags. In this scenario a complete tag pair like <start id="foo"/>annotated text<end id="foo"/> mark the text to be annotated. Supports overlapping annotations. Drawback is that agent must manipulate opague ids.
  - external
    - A separate data structure tracks annotated text ranges.
    - Drawback is that understanding diffs and manipulating annotations requires manipulating opaque ids.

## Tree Structure

- anonymous nodes with opaque ids vs folder paths with semantic names
- folder paths allow for a shorter, more comprehensible text diff of the tree
- opaue ids place some burden on the agent for decoding and understanding the diff

## IDs

- opaque
  - Things like UUIDv7 or SHAs.
  - Downside is burden placed on agents to manipulate ids correctly.
  - Downside is ids carry no semantics that would help in understanding structure and meaning.
  - Upside is that UUIDs and SHAs are distributed system friendly.
- semantic
  - Things like folder and file names.
  - Downside is that agent needs to generate unique names. Platform can help by rejecting creation of objects with duplicate ids.
  - Downside is that semantics may change or get stale after initial id assignment. Might add burden to agent to keep id semantics in alignment via rename operations.
  - Advantage is that top level tree organization can be understood with out reading and understanding full text of leaf nodes.

