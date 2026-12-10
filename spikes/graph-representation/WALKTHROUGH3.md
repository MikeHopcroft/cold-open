# A readable tree, followed by a useful change report

## 1. What we want the agent to understand

An author has changed a play. We want the agent to understand **where the
changes belong, what moved, and which words changed**, without comparing two
large copies of the play.

The proposed answer has three parts:

1. A small outline that gives the changed nodes readable context.
2. Changes to the ordered lists of children.
3. Text patches for the fields whose values changed.

The application computes the patches. The agent should spend its effort
understanding the author's work, not discovering differences mechanically.

**This is a proposal, not output from the current spike implementation.**
The examples introduce a new, small teaching play. They do not describe the
larger fixture used by the earlier walkthroughs, and they do not change the
existing storage schema or adopt new production APIs.

## 2. The play before editing

Start with this human-readable outline. There are no technical identifiers
to decode yet:

```text
The Salt House
  Act One
    Arrival
      Fog at the gate.
      Fog at the door.
      The bell is silent.

    Discovery
      A letter waits on the table.

  Act Two
    Departure
      The tide turns.
```

In this example, acts and scenes form an ordered tree. Each scene owns a prose
field. There is no shared passage, duplicate scene reference, or author-managed
graph traversal to explain.

Annotations and links between conversation turns can still exist in the
underlying system. They do not need to appear in an ordinary manuscript
change report.

## 3. The intended edits

Make three author-visible changes:

1. Change Arrival's heading to **Coming Ashore**.
2. Replace **"Fog at the door."** with **"The door opens."**
3. Move that scene to the beginning of **Act Two**, before Departure.

Do not create a replacement scene. It is the same scene, with a different
heading, edited prose and a new parent. Discovery and Departure are unchanged.

Here is the result:

```text
The Salt House
  Act One
    Discovery
      A letter waits on the table.

  Act Two
    Coming Ashore
      Fog at the gate.
      The door opens.
      The bell is silent.

    Departure
      The tide turns.
```

### What a plain outline diff shows

A line-oriented comparison of those human outlines might look like this.
Markdown viewers normally color removed lines red and added lines green:

```diff
 The Salt House
   Act One
-    Arrival
-      Fog at the gate.
-      Fog at the door.
-      The bell is silent.
-
     Discovery
       A letter waits on the table.

   Act Two
+    Coming Ashore
+      Fog at the gate.
+      The door opens.
+      The bell is silent.
+
     Departure
       The tide turns.
```

This is readable, but the move causes the entire scene to appear removed and
added. Most of its prose did not change.

We can do better because the system knows it is the **same scene**:
report its move separately, then show only the actual wording differences.

## 4. The small amount of system-defined structure

The proposed author-facing tree has three reserved properties:

| Property | Meaning |
|---|---|
| `_id` | A stable identifier for this node. |
| `_type` | Its assigned type, used to interpret and present it. |
| `_children` | An optional ordered array of child nodes. |

Other fields belong to the author. A type guide may describe `heading`,
`prose`, `name`, `citation`, or something else. No universal `title` field
is required.

For example, the edited scene would be represented as:

```json
{
  "_id": "scene-17",
  "_type": "scene",
  "heading": "Coming Ashore",
  "prose": "Fog at the gate.\nThe door opens.\nThe bell is silent."
}
```

The scene's identity is `scene-17`, not its heading or its array index.
Moving or relabeling it does not change that identity. An absent `_children`
and an empty `_children` both mean no children in a complete stored node;
an incomplete read must explicitly say when children were not returned.

For this example, the identifiers are:

| Identifier | Node |
|---|---|
| `project-1` | The Salt House |
| `act-1` | Act One |
| `act-2` | Act Two |
| `scene-17` | Arrival, later headed Coming Ashore |
| `scene-18` | Discovery |
| `scene-19` | Departure |

These are illustrative stable identifiers, not proposed requirements for the
spelling or numbering of real IDs.

## 5. Give paths readable labels without using labels as addresses

A bare path such as:

```text
project-1 > act-2 > scene-17
```

identifies ancestry but says little about the play. Instead, show the ID, type
and a short display label at each level:

```text
project-1 (play): The Salt House
  act-2 (act): Act Two
    scene-17 (scene): Coming Ashore
```

The label helps the reader understand the location. The ID remains the
unambiguous target for a read or edit.

### Where labels come from

The type guide can optionally nominate a **display field**. For this teaching
example:

```json
{
  "play": { "displayField": "name" },
  "act": { "displayField": "name" },
  "scene": { "displayField": "heading" }
}
```

Those are illustrative guide settings, not implemented settings. They say
which author-defined field to show; they do not make those fields universally
required, unique, or part of a node's identity.

If no display field is specified, use a short preview of owned text content.
Because a node can own multiple text fields, that fallback needs a deterministic
rule. A candidate rule for this proposal is:

1. Use the nominated display field if it contains nonempty text.
2. Otherwise use the first nonempty author-defined text field in the type
   guide's field order, followed by remaining fields in key order.
3. If no suitable text exists, show only the ID and type.

Make the label one line and truncate it at a configured character limit,
adding `...` when it is shortened. The exact limit is a parameter to evaluate,
not a reason to copy a whole text field into every breadcrumb.

For example, a node without a display-field setting might appear as:

```text
note-8 (research-note): The keeper's diary records a second light near...
```

Changing the displayed field, its text, or the truncation limit does not
change the node's address.

## 6. The change report: context first

For our three edits, a compact context outline can show both affected parents
and the scenes mentioned by their child-list patches:

```text
Context after the changes

project-1 (play): The Salt House
  act-1 (act): Act One
    scene-18 (scene): Discovery
  act-2 (act): Act Two
    scene-17 (scene): Coming Ashore
    scene-19 (scene): Departure
```

Common ancestors appear once. The agent does not receive a repeated full
path before every changed field.

This outline uses **after-version placement and labels**. The patches below
identify the old parent and old heading. If a node was deleted, its context
would have to come from the before version and be marked as such.

This is a context report, not a second copy of the manuscript. Discovery and
Departure are named to make the structural change understandable; their
unchanged prose is not returned.

## 7. Structural changes: patch the parents' child lists

Each parent's `_children` has an explicit order. Compare those lists by child
ID and produce a patch, just as a text diff compares lines.

For Act One:

```diff
Parent act-1 (act): Act One
@@ -1,2 +1 @@
-scene-17
 scene-18
```

For Act Two:

```diff
Parent act-2 (act): Act Two
@@ -1 +1,2 @@
+scene-17
 scene-19
```

Here each line represents one child ID, not one prose line. The same
`scene-17` leaves one parent and enters another. No node is created or deleted.
The application can therefore describe this as:

> Scene scene-17 moved from Act One to Act Two, before Departure.

That statement follows from identity and the two ordered lists, not from
similarity between headings or prose.

This approach also covers:

- **Reordering:** one parent's ordered list changes.
- **Creation:** a new ID is listed as created, and appears in a parent's list.
- **Deletion:** an ID is listed as deleted, and disappears from its parent's
  list. Removing a subtree must also make the deletion scope explicit.
- **Moving a subtree:** the old and new parents' lists change, but unchanged
  descendants are not reported as independently moved.

Creating or deleting an empty node still counts as a structural change.
Its existence must not depend on whether it owns text.

The report should include both affected parent changes for a move. A future
scoped or paged report must explicitly disclose if one side is outside the
returned portion; a disappearance alone is not proof of deletion.

For long child lists, return hunks around the changes rather than both full
arrays. Multiple patch layouts can describe an ambiguous reorder; a computed
patch is not a recording of the author's original command sequence.

## 8. Value changes: give the agent the actual text patches

Group changes by owning node ID, then by author-defined field key.

### Heading

```diff
Node scene-17 / field heading
@@ -1 +1 @@
-Arrival
+Coming Ashore
```

### Prose

```diff
Node scene-17 / field prose
@@ -1,3 +1,3 @@
 Fog at the gate.
-Fog at the door.
+The door opens.
 The bell is silent.
```

The agent sees the important wording change immediately. It does not have
to compare two whole scenes or retrieve both prose values to discover which
sentence changed.

Changing `heading` is a **value change**, not a structural rename. It happens
to change the scene's display label. Moving the scene is the separate
structural change shown above.

The same rule applies to any other author-defined text field. We do not
special-case a field literally named `title`.

The hunk headers specify old and new line ranges. A long field can therefore
show just a few changed lines and nearby context, without presenting the
excerpt as the complete field.

Field addition and removal also need an explicit distinction from editing
an existing value. In particular, adding an empty field and having no field
are different. The small example here edits two existing fields; the eventual
report format must represent field presence separately where it changes.

## 9. A proposed serialized report

The outlines and annotated diffs above are human renderings. JSON provides
safe string escaping and explicit nesting for the actual tool response.
Here is one proposed serialization of the **same complete example**:

```json
{
  "base": "before",
  "head": "after",
  "context": {
    "id": "project-1",
    "type": "play",
    "label": "The Salt House",
    "children": [
      {
        "id": "act-1",
        "type": "act",
        "label": "Act One",
        "children": [
          { "id": "scene-18", "type": "scene", "label": "Discovery" }
        ]
      },
      {
        "id": "act-2",
        "type": "act",
        "label": "Act Two",
        "children": [
          { "id": "scene-17", "type": "scene", "label": "Coming Ashore" },
          { "id": "scene-19", "type": "scene", "label": "Departure" }
        ]
      }
    ]
  },
  "structure": {
    "created": [],
    "deleted": [],
    "children": [
      {
        "parent": "act-1",
        "diff": "@@ -1,2 +1 @@\n-scene-17\n scene-18\n"
      },
      {
        "parent": "act-2",
        "diff": "@@ -1 +1,2 @@\n+scene-17\n scene-19\n"
      }
    ]
  },
  "values": [
    {
      "node": "scene-17",
      "fields": {
        "heading": "@@ -1 +1 @@\n-Arrival\n+Coming Ashore\n",
        "prose": "@@ -1,3 +1,3 @@\n Fog at the gate.\n-Fog at the door.\n+The door opens.\n The bell is silent.\n"
      }
    }
  ],
  "complete": true
}
```

Read this in order:

1. `base` and `head` identify the compared versions once. The words `before`
   and `after` are explanatory placeholders for actual version identifiers.
2. `context` supplies readable, after-version ancestry and labels.
3. `structure` says no nodes were created or deleted, and shows the two
   changed child lists.
4. `values` contains the heading and prose patches for `scene-17`.
5. `complete` says that all changes in the requested comparison are included.
   It does not say all unchanged content has been returned.

The `context` objects are summaries, not stored nodes: `label` is computed,
and `children` contains context rows rather than the stored `_children`.
That is why their property names differ from the author-facing tree.

This JSON is intentionally illustrative, not a finalized API. Field
addition/removal, deletion scope, missing final newlines and continuation
still need exact conventions. A UI could consume the same information and
render structural changes and red/green text patches; it would not parse
an English agent summary to reconstruct them.

## 10. Showing less without implying that nothing else exists

There are different reasons to omit information. Each needs a simple local
indication, not an unexplained empty array or a bare `...` everywhere.

| What is shortened? | What the reader needs to know |
|---|---|
| A display label | It is a shortened one-line preview, not the full field value. |
| Unchanged prose around a hunk | The old/new line locations; the excerpt is a patch, not a full text read. |
| Unchanged siblings in context | How many children were skipped, and where, when the count is known. |
| Descendants below a requested depth | Children exist but were not expanded. |
| A node's field list | More field names exist than were returned. |
| Actual changes because of a response limit | The change report is incomplete, with a usable continuation or refinement instruction. |

A label and a child omission should look different:

```text
project-1 (play): The Salt House
  act-2 (act): Act Two
    ... 3 children omitted
    scene-17 (scene): A late arrival at the salt house during...
    ... 10 children omitted
```

The trailing dots shorten a label. The separate lines disclose omitted
children. Neither means those children were deleted.

For JSON, a context child placeholder might be:

```json
{ "omittedChildren": 3 }
```

A field-name listing might end with:

```json
{ "moreFields": true }
```

These are candidate report markers, not values inserted into the author's
tree. An omitted prose excerpt likewise needs a way to request the full field
by node ID, field key and version.

Crucially, **omitting unchanged context is not the same as omitting changes**.
A complete change report can have a very small context outline. If actual
changes are left out, `complete` cannot remain true.

## 11. The same representation supports browsing and editing

The change report fits a small, familiar workflow:

| Task | Proposed behavior |
|---|---|
| `ls` | List a node's author-defined field keys and immediate child IDs, types and display labels. Do not copy all field values. |
| `tree` | Show the nested context outline to a requested depth, marking omitted children. |
| `grep` | Return matching node IDs, field keys, line locations and snippets, with shared ancestor context where useful. |
| Read | Retrieve a field or line range by node ID, field key and version. |
| Diff | Return the context outline, child-list patches and field patches described here. |
| Edit | Target stable IDs and field keys; use an explicit expected version and precise changes. |

For example, after seeing the prose patch, a follow-up read targets
`scene-17` / `prose`, not the visible words "Coming Ashore". A later heading
change cannot make that address point to the wrong scene.

A full ID path can describe ancestry, but is unnecessary on every edit.
It changes when an ancestor moves, while the target node's own ID does not.

The diff remains a description of observed changes, not necessarily the
write API or a history of original editing commands. Exact text edits still
need to go through the editing machinery that maintains annotations.

## 12. What to test next

This proposal is more substantive than choosing between JSON and JSON with
an extra heading. It changes what work the application does for the agent:
it provides computed structural and text patches with readable context.

The next experiment should test:

- Whether an agent correctly explains the heading change, sentence replacement
  and scene move without reading both full trees.
- Whether a moved subtree generates only the relevant parent changes, not
  noise for all descendant paths.
- Whether duplicate labels, absent display fields and long fallback previews
  still lead to correct editing targets.
- Whether field presence, ordered-list changes and omitted material remain
  unambiguous in larger examples.
- Actual serialized bytes and tokens using a named tokenizer, including
  context, patches and any follow-up reads.
- End-to-end task correctness, cost and latency, rather than assuming a shorter
  response automatically improves all three.

No token counts, model-comprehension results or production performance claims
are established by this document. The goal is to make the next implementation
and experiment address the real question:

> Can we make the change obvious, keep its location understandable, and avoid
> spending the agent's context window on work the application can do exactly?

The [spike report](README.md) describes the existing implementation.
[WALKTHROUGH2.md](WALKTHROUGH2.md) explains its earlier JSON-based presentations.
This document proposes the next direction rather than claiming those
presentations already implement it.
