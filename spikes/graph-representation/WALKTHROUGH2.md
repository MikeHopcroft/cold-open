# Showing an author or an agent what changed

## 1. What this document illustrates

Suppose an author edits a scene. We want both the application's UI and an AI
agent to understand the result:

- Which scene changed?
- What was its old title, and what is its new title?
- Which words changed in its prose?
- Is this the complete answer, or is more information available?

This walkthrough starts with a small play, makes **two edits**, and shows three
ways the current spike can present the resulting change data to an agent.
It then explains how the UI uses the same data.

The three approaches are:

1. **JSON:** give the agent a JSON object describing the changed fields.
2. **JSON with a heading:** put explanatory framing before the same changes,
   with one change per line.
3. **JSON plus an instruction:** put the JSON object and a short instruction
   together in another JSON object.

These are modest formatting alternatives, not three different algorithms for
finding changes. In particular, **none currently produces the concise,
word-by-word explanation that a human editor would naturally write**. The
examples below make that limitation visible rather than assuming it away.

## 2. The play before editing

Here is the existing synthetic play, rendered as an outline for people. The
indentation represents acts, scenes, prose and references to reusable material.
There are no database identifiers in this view.

```text
The Salt House
  Act One
    Arrival
      Prose:
        Fog at the gate.
        Fog at the door.
        The bell is silent.
      Referenced material:
        The bell
        An old note
      Tags:
        fog
        fog

    Discovery
      Referenced material:
        The bell
      Other beats:
        Extra 0 through Extra 23

    Empty room
      No child beats.

Reusable material
  The bell
    Prose:
      A bell rings through the fog.
      (That line is repeated 60 times in the test data.)
    Related scene:
      A link back to the first scene in Act One.

  An old note
    Prose:
      A note that will be deleted.
```

Some explanations of this human rendering:

- **The bell is one piece of material referenced from two scenes.** It is not
  two independently stored copies of the prose.
- "Reusable material" is an explanatory grouping in this document, not another
  act or a stored folder. The note can be understood as material attached to
  Arrival; the bell demonstrates sharing.
- Discovery's 24 title-only filler beats are grouped into one line here. They
  exercise long lists in other tests; their individual titles do not matter
  for these two edits.
- The repetition note is explanatory, not part of the bell's stored prose.
  The prose line "A note that will be deleted." is not an instruction in this
  walkthrough: we will leave the note alone.
- This is a deliberately skeletal test play, not a finished dramatic work.

## 3. The changes we will make

Make exactly these changes:

1. Rename the scene **Arrival** to **Coming ashore**.
2. In that scene's prose, replace **"Fog at the door."** with **"The door opens."**

Leave everything else alone. Do not move or duplicate material, delete the
note, reorder beats, or change any field names.

This is deliberately a simpler editing example than the default spike demo,
which also exercises moves, deletion, additional references and a field-key
rename. We start from its original play but apply only these two edits, so
the examples can show the **complete answer without paging or unrelated
structural changes**.

## 4. The resulting play as a text diff

Here is the difference between the human outlines before and after the edit.
Lines beginning with `-` are removed; lines beginning with `+` are added.
Markdown viewers that support diff highlighting normally show them in red
and green. The whole changed scene and its surrounding act are included;
the unchanged remainder of the outline is outside this excerpt.

```diff
 The Salt House
   Act One
-    Arrival
+    Coming ashore
       Prose:
         Fog at the gate.
-        Fog at the door.
+        The door opens.
         The bell is silent.
       Referenced material:
         The bell
         An old note
       Tags:
         fog
         fog
```

Reading this, a human can immediately say:

> The scene was renamed from Arrival to Coming ashore. In its prose,
> "Fog at the door." was replaced with "The door opens." Everything else
> in the scene stayed the same.

**That sentence and this red/green illustration are explanations written for
this document. They are not output produced by the spike's agent renderer.**

Now compare that experience with the three implemented presentations.

## 5. Approach A: give the agent JSON describing the changed fields

### How it works

The application compares the story before editing with the story afterward.
It finds that two fields changed: this scene's prose and its title.
It returns their old and new values in a JSON object.

The agent does **not** receive both complete plays and have to discover which
scene or fields changed. That work has already been done. However, the
application has **not** identified the changed words within the prose: the
agent must still compare the old and new prose to explain the sentence edit.

Before looking at the JSON, just four identifiers need explanation:

| Identifier | Meaning in this example |
|---|---|
| `arrival` | The scene's permanent internal name. Renaming its visible title does not change this identifier. |
| `arrival-body` | The permanent identifier of that scene's prose field. |
| `arrival-title` | The permanent identifier of its title field. |
| Long strings of letters and digits | Computer-generated identifiers for the before/after story versions and the comparison request. You do not need to decode them. |

### What the agent receives

This is real output from the spike for the two edits above. It is formatted
with indentation here so a person can read it; the actual `renderJson` function
removes the extra whitespace. No fields or change records have been left out.

```json
{
  "query": "ac0caccbbf0766116c762082e6232c8d0fda8ae363d818b1611cfc8fa2069d48",
  "revisions": [
    "e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61",
    "a218291c9777fa2341378a0da109d7de7cb19f1f0419f5f095a43beab824cfcd"
  ],
  "collection": "net-endpoint-differences",
  "selection": {
    "scope": { "kind": "nodes", "ids": ["arrival"] },
    "includeIncomingChildren": false,
    "rootPresence": null
  },
  "items": [
    {
      "kind": "entry",
      "entryId": "arrival-body",
      "before": {
        "entryId": "arrival-body",
        "role": "field",
        "location": { "nodeId": "arrival", "field": "body", "label": "Arrival" },
        "value": {
          "type": "text",
          "preview": "Fog at the gate.\nFog at the door.\nThe bell is silent.",
          "length": 53,
          "coverage": "complete",
          "handle": {
            "revision": "e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61",
            "entryId": "arrival-body"
          }
        }
      },
      "after": {
        "entryId": "arrival-body",
        "role": "field",
        "location": { "nodeId": "arrival", "field": "body", "label": "Coming ashore" },
        "value": {
          "type": "text",
          "preview": "Fog at the gate.\nThe door opens.\nThe bell is silent.",
          "length": 52,
          "coverage": "complete",
          "handle": {
            "revision": "a218291c9777fa2341378a0da109d7de7cb19f1f0419f5f095a43beab824cfcd",
            "entryId": "arrival-body"
          }
        }
      },
      "observation": "changed",
      "valueChanged": true,
      "locationChanged": false
    },
    {
      "kind": "entry",
      "entryId": "arrival-title",
      "before": {
        "entryId": "arrival-title",
        "role": "field",
        "location": { "nodeId": "arrival", "field": "title", "label": "Arrival" },
        "value": {
          "type": "string",
          "preview": "Arrival",
          "length": 7,
          "coverage": "complete",
          "handle": {
            "revision": "e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61",
            "entryId": "arrival-title"
          }
        }
      },
      "after": {
        "entryId": "arrival-title",
        "role": "field",
        "location": { "nodeId": "arrival", "field": "title", "label": "Coming ashore" },
        "value": {
          "type": "string",
          "preview": "Coming ashore",
          "length": 13,
          "coverage": "complete",
          "handle": {
            "revision": "a218291c9777fa2341378a0da109d7de7cb19f1f0419f5f095a43beab824cfcd",
            "entryId": "arrival-title"
          }
        }
      },
      "observation": "changed",
      "valueChanged": true,
      "locationChanged": false
    }
  ],
  "coverage": { "state": "complete", "total": 2, "next": null }
}
```

### What to notice

Start with `items`, not the long identifiers at the top:

- The first item says that the prose field changed. Its `before` and `after`
  values contain the two three-line texts.
- The second item says that the title field changed. Its values are `Arrival`
  and `Coming ashore`.
- `valueChanged: true` means the field's contents changed.
  `locationChanged: false` means the field still belongs to the same scene
  under the same field name. Changing a title is not moving the scene.
- The prose item's `label` also changes to Coming ashore because that is the
  new title of its owning scene. That repeated label is context, not a third
  edit to the play.
- `coverage` at the bottom says **both change records are included**. There
  is no next page. This is the complete comparison for the requested scene,
  not a claim that the response contains all the play's text.

Here is a plain-English translation of the remaining machinery:

| Property | Why it is present |
|---|---|
| `selection` | Records what was requested: compare this scene's own fields and lists, not its descendants or other scenes' references to it. |
| `revisions` | Identifies the exact before version first, then the after version. |
| `query` | Identifies this comparison request; useful for continuation in larger examples. |
| `collection` | Says that the items describe differences between two versions, not a list of scenes. |
| `preview` and its `coverage` | Say how much of a value is shown. Both prose values happen to fit completely here. |
| `handle` | Gives the field identifier and exact story version needed to retrieve that value later. |

`rootPresence` is unused for this kind of request and is null. The flag
`includeIncomingChildren: false` excludes other scenes' hierarchy references
to this scene. Neither setting represents an additional story edit.

### Advantages and limitations

**Advantages:** the fields and their meanings are explicit; another program
can inspect them without parsing English; stable identifiers distinguish a
renamed scene from a deleted-and-recreated one. Old values remain tied to the
correct story version.

**Limitations:** this is a lot of machinery around two simple edits. It is
not as immediately understandable as the red/green view. The agent still has
to work out that one particular sentence was replaced.

For longer prose, only the beginning of each value may appear. A change later
in the text could leave those two previews identical. The application still
detects that the field changed, but the agent must retrieve more text before
it can describe the wording change. This approach supplies retrieval addresses;
it does not solve detailed prose-diff presentation.

## 6. Approach B: add a heading and put each change on its own line

### How it works

Take the same change data as A. Put the request details in a line beginning
`GENERATED VIEW`, add a warning about interpreting the data, and print one
change record per line.

This is called a text format because the result is a sequence of framed
lines rather than one JSON document. **The individual records are still
JSON, with the same contents as A.**

### What the agent receives

The following is the complete output of `renderAgent` for this example:
a header, a warning, and two change lines. The long lines are genuinely what
the function produces; they have not been abbreviated.

```text
GENERATED VIEW {"query":"ac0caccbbf0766116c762082e6232c8d0fda8ae363d818b1611cfc8fa2069d48","revisions":["e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61","a218291c9777fa2341378a0da109d7de7cb19f1f0419f5f095a43beab824cfcd"],"collection":"net-endpoint-differences","selection":{"scope":{"kind":"nodes","ids":["arrival"]},"includeIncomingChildren":false,"rootPresence":null},"coverage":{"state":"complete","total":2,"next":null}}
DATA (JSON-quoted stored values; endpoint facts do not establish original commands):
{"kind":"entry","entryId":"arrival-body","before":{"entryId":"arrival-body","role":"field","location":{"nodeId":"arrival","field":"body","label":"Arrival"},"value":{"type":"text","preview":"Fog at the gate.\nFog at the door.\nThe bell is silent.","length":53,"coverage":"complete","handle":{"revision":"e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61","entryId":"arrival-body"}}},"after":{"entryId":"arrival-body","role":"field","location":{"nodeId":"arrival","field":"body","label":"Coming ashore"},"value":{"type":"text","preview":"Fog at the gate.\nThe door opens.\nThe bell is silent.","length":52,"coverage":"complete","handle":{"revision":"a218291c9777fa2341378a0da109d7de7cb19f1f0419f5f095a43beab824cfcd","entryId":"arrival-body"}}},"observation":"changed","valueChanged":true,"locationChanged":false}
{"kind":"entry","entryId":"arrival-title","before":{"entryId":"arrival-title","role":"field","location":{"nodeId":"arrival","field":"title","label":"Arrival"},"value":{"type":"string","preview":"Arrival","length":7,"coverage":"complete","handle":{"revision":"e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61","entryId":"arrival-title"}}},"after":{"entryId":"arrival-title","role":"field","location":{"nodeId":"arrival","field":"title","label":"Coming ashore"},"value":{"type":"string","preview":"Coming ashore","length":13,"coverage":"complete","handle":{"revision":"a218291c9777fa2341378a0da109d7de7cb19f1f0419f5f095a43beab824cfcd","entryId":"arrival-title"}}},"observation":"changed","valueChanged":true,"locationChanged":false}
```

### What to notice

The two records are exactly the two items in A. The title change is still a
before/after pair, and the changed sentence is still not marked within the
prose. Adding the heading has not made the explanation smarter.

The warning means: "These are observed differences between versions, not a
recording of the author's commands." For example, an author could have changed
the title several times before settling on Coming ashore. Comparing the two
versions cannot reveal that intermediate sequence.

Stored prose remains inside quoted JSON strings, separate from the generated
heading. That is a presentation distinction, not a demonstrated guarantee
about how a model will interpret the text.

### Advantages and limitations

**Advantages:** the request description is separated from individual change
records, and each record has a clear line boundary. That might be useful when
assembling tool responses.

**Limitations:** this is not a concise English explanation, and those long
lines are not particularly pleasant for a person to scan. It retains A's
verbosity and prose-comparison work, then adds a little more text. We have
not established that the framing helps an agent understand the edits.

## 7. Approach C: keep the JSON and attach a short instruction

### How it works

Put A's entire result under a property called `data`. Add a `guidance`
property containing one sentence about how to interpret it.

The instruction used by the demo says:

> Net endpoint facts only; prose and lists have pinned retrieval handles.

In ordinary language: "This describes differences between the two story
versions, not every intermediate edit. The supplied addresses retrieve
prose and lists from the specified versions."

This is the extent of the current "hybrid": **structured data plus a fixed
instruction**, not structured data plus an automatically written explanation
of these particular edits.

### What the agent receives

The full serialization appears below. It contains the same two records as A,
not an abridged answer. Whitespace is expanded for readability; the measured
serialization has no indentation.

<details>
<summary>Show the full JSON-plus-instruction payload</summary>

```json
{
  "data": {
    "query": "ac0caccbbf0766116c762082e6232c8d0fda8ae363d818b1611cfc8fa2069d48",
    "revisions": [
      "e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61",
      "a218291c9777fa2341378a0da109d7de7cb19f1f0419f5f095a43beab824cfcd"
    ],
    "collection": "net-endpoint-differences",
    "selection": {
      "scope": { "kind": "nodes", "ids": ["arrival"] },
      "includeIncomingChildren": false,
      "rootPresence": null
    },
    "items": [
      {
        "kind": "entry",
        "entryId": "arrival-body",
        "before": {
          "entryId": "arrival-body",
          "role": "field",
          "location": { "nodeId": "arrival", "field": "body", "label": "Arrival" },
          "value": {
            "type": "text",
            "preview": "Fog at the gate.\nFog at the door.\nThe bell is silent.",
            "length": 53,
            "coverage": "complete",
            "handle": {
              "revision": "e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61",
              "entryId": "arrival-body"
            }
          }
        },
        "after": {
          "entryId": "arrival-body",
          "role": "field",
          "location": { "nodeId": "arrival", "field": "body", "label": "Coming ashore" },
          "value": {
            "type": "text",
            "preview": "Fog at the gate.\nThe door opens.\nThe bell is silent.",
            "length": 52,
            "coverage": "complete",
            "handle": {
              "revision": "a218291c9777fa2341378a0da109d7de7cb19f1f0419f5f095a43beab824cfcd",
              "entryId": "arrival-body"
            }
          }
        },
        "observation": "changed",
        "valueChanged": true,
        "locationChanged": false
      },
      {
        "kind": "entry",
        "entryId": "arrival-title",
        "before": {
          "entryId": "arrival-title",
          "role": "field",
          "location": { "nodeId": "arrival", "field": "title", "label": "Arrival" },
          "value": {
            "type": "string",
            "preview": "Arrival",
            "length": 7,
            "coverage": "complete",
            "handle": {
              "revision": "e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61",
              "entryId": "arrival-title"
            }
          }
        },
        "after": {
          "entryId": "arrival-title",
          "role": "field",
          "location": { "nodeId": "arrival", "field": "title", "label": "Coming ashore" },
          "value": {
            "type": "string",
            "preview": "Coming ashore",
            "length": 13,
            "coverage": "complete",
            "handle": {
              "revision": "a218291c9777fa2341378a0da109d7de7cb19f1f0419f5f095a43beab824cfcd",
              "entryId": "arrival-title"
            }
          }
        },
        "observation": "changed",
        "valueChanged": true,
        "locationChanged": false
      }
    ],
    "coverage": { "state": "complete", "total": 2, "next": null }
  },
  "guidance": "Net endpoint facts only; prose and lists have pinned retrieval handles."
}
```

</details>

### What to notice

Only the outer `data` and `guidance` properties are new. No information has
been removed from the comparison, and no explanation of the door sentence has
been added. The guidance is the same sentence regardless of which edits
actually occurred.

### Advantages and limitations

**Advantages:** a caller can provide interpretation instructions while leaving
the change data programmatically accessible. Instructions and stored content
are separate properties.

**Limitations:** the current instruction is itself jargon-heavy. It adds
length without describing this particular change or reducing the agent's work
of comparing prose. Whether such guidance improves model behavior is untested.
The demonstration constructs this wrapper directly; it is not a third
comparison algorithm.

## 8. Where does the UI fit?

The UI does not need to read any agent-facing text. It starts with the
JavaScript object that A serializes into JSON.

In this example, the client adapter separates its two change records into:

| UI responsibility | Data supplied by the adapter |
|---|---|
| Show the title change | The complete `arrival-title` change record from A, including old and new values. |
| Open a prose comparison | The before and after retrieval addresses for `arrival-body`, plus the old and new scene labels. |
| Show whether more changes remain | The same `complete`, `total: 2`, `next: null` information. |

When the UI opens the prose comparison, `openTextPair` returns this object:

```json
{
  "entryId": "arrival-body",
  "before": "Fog at the gate.\nFog at the door.\nThe bell is silent.",
  "after": "Fog at the gate.\nThe door opens.\nThe bell is silent."
}
```

A text-diff component can compare these two strings and render the changed
lines in red and green, as in section 4. The spike supplies the strings; it
does not install a finished graphical diff component.

So "use the same data" means something concrete: the agent presentation and
the UI both start from the same two change records. Neither has to extract
information from the other's display. It does **not** mean the current
agent presentation is as helpful as a graphical text diff.

## 9. What have we learned from these alternatives?

For this two-edit example, the actual serialized UTF-8 sizes are:

| Approach | Bytes | Explains exactly which prose sentence changed? |
|---|---:|---|
| A. JSON | 2,010 | No; provides the old and new field values. |
| B. JSON with a heading | 2,100 | No; provides the same values. |
| C. JSON plus an instruction | 2,104 | No; provides the same values. |

The counts exclude Markdown fences and explanatory text. A and C are measured
without pretty-printing. These are byte counts, not token counts or model
comprehension scores.

The useful implemented result is that we can identify changed fields, retain
their identities and old values, and give both UI and agent access to the
correct versions. **We have not yet demonstrated a better way to explain
those changes to an agent.** B and C are small variations on A, not major
advances in readability.

A more substantive next experiment would compare A against a presentation
that includes line-level prose differences or a concise explanation like
the one in section 4, while preserving identifiers for follow-up reads and
edits. That presentation has not been implemented here, and this walkthrough
does not claim that a model has evaluated any of the three current forms.

## Reproducing this particular example

The examples above were generated using the existing spike functions. This
code builds the two-edit version; it intentionally does **not** use the default
demo's after version. Run it from the repository root in PowerShell:

```powershell
@'
import { GraphSnapshot } from './spikes/graph-representation/read.ts';
import { snapshots } from './spikes/graph-representation/fixture.ts';
import { compare, comparisonPage } from './spikes/graph-representation/compare.ts';
import { renderAgent, renderJson } from './spikes/graph-representation/render.ts';

const { before } = snapshots();
const image = before.exportImage();
for (const entry of image.entries) {
  if (entry.entry_id === 'arrival-title') {
    entry.text_value = 'Coming ashore';
  }
  if (entry.entry_id === 'arrival-body') {
    entry.text_value = 'Fog at the gate.\nThe door opens.\nThe bell is silent.';
  }
}
const after = new GraphSnapshot('walkthrough-two-edits', 'project', image);
const result = comparisonPage(compare(before, after, {
  scope: { kind: 'nodes', ids: ['arrival'] },
  includeIncomingChildren: false,
}));

console.log('A:\n' + renderJson(result));
console.log('B:\n' + renderAgent(result));
console.log('C:\n' + JSON.stringify({
  data: result,
  guidance: 'Net endpoint facts only; prose and lists have pinned retrieval handles.',
}));
'@ | node --input-type=module
```

For broader scope, paging and other graph-edit cases, see the
[spike report](README.md). The earlier [walkthrough](WALKTHROUGH.md) documents
the default demo's larger change set; it is not the editing scenario used here.
