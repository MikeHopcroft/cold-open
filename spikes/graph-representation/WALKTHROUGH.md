# Graph representations: a worked example

This is the illustrated companion to the [spike report](README.md). Start here
to see the story, the alternatives, and what each consumer actually receives.

## 1. What are the alternatives?

There are **not three different graph models implemented here**. There is one
structured read/comparison contract, with three agent-facing encodings:

| Approach | What the agent receives | What changes between approaches? |
|---|---|---|
| A. Structured JSON | One serialized object with selection, facts and coverage. | The baseline encoding of the shared contract. |
| B. JSON-lines text | A generated header, a warning, then one JSON fact per line. | Presentation and framing, not the underlying facts. |
| C. Hybrid | The structured object under `data`, plus a `guidance` string. | Adds a short interpretation instruction. |

The client uses the shared object directly, with an adapter for structural
changes and before/after prose. It does **not** parse B or C to recover facts.
A raw JSON patch is a separate debugging baseline, discussed below.

Importantly, B is still JSON-heavy. We have **not** implemented a substantially
terser outline language or an English summarizer. The original experiment plan
allowed those candidates; the current implementation establishes the common
contract first. Calling these three encodings does not imply three fundamentally
different solutions, or evidence that one is easier for an LLM to understand.

```text
Before snapshot + after snapshot
                |
       Identity-aware comparison
                |
        Structured comparison page
                |
                +-- A: serialize JSON ------------> agent
                +-- B: frame as JSON lines -------> agent
                +-- C: add guidance envelope -----> agent
                |
                +-- Client adapter
                      +-- structural facts ------> change list
                      +-- pinned text handles ---> before/after text view
```

## 2. The play, in human form

The fixture is an intentionally skeletal, synthetic play called **The Salt
House**, not a complete manuscript. Most filler beats have only titles. There
are no characters or dialogue beyond the prose shown here. The bell's ringing
and silence are test material, not an attempt at a consistent finished scene.

### Before the turn

```text
The Salt House                         [project]
  Act One                              [act]
    Arrival                            [arrival]
      The bell                         [shared, via arrival-shared]
      An old note                      [doomed, via arrival-doomed]
    Discovery                          [discovery]
      The bell                         [shared, via discovery-shared]
      Extra 0                          [extra00]
      Extra 1                          [extra01]
      ... Extra 2 through Extra 22 ...
      Extra 23                         [extra23]
    Empty room                         [empty; an existing empty child list]
```

The filler range is abbreviated in this human outline only: all 24 beats
really exist. Before editing, Discovery has 25 child occurrences.

**Arrival's prose** (field `body`, stable entry id `arrival-body`):

```text
Fog at the gate.
Fog at the door.
The bell is silent.
```

**The bell's prose** (entry `shared-body`):

```text
A bell rings through the fog.
```

That exact line, including its trailing newline, is repeated **60 times** in
the fixture to exercise long-text previews and retrieval. It is stored once,
even though the beat appears in two scenes.

**An old note's prose** (entry `doomed-body`):

```text
A note that will be deleted.
```

Other details that matter for representation:

- Arrival has a `tags` list containing two separate string entries, both `fog`.
  Equal values do not make those entries the same identity.
- The bell has a non-hierarchy `related` reference back to Arrival. Following
  both `children` and `related` encounters a cycle; ordinary outlines follow
  only `children`.
- Discovery and Empty room have no prose field. That is different from prose
  being omitted from a requested projection.
- Readable ids such as `arrival` are synthetic handles, not titles. Renaming
  Arrival does not change its node id.

### After the turn

```text
The Salt House                         [project]
  Act One                              [act]
    Coming ashore                      [arrival; now no child occurrences]
    Discovery                          [discovery]
      Extra 0                          [extra00; now first]
      The bell                         [shared, via discovery-shared]
      The bell                         [shared, via new-reference]
      The bell                         [shared, via arrival-shared]
      Extra 1                          [extra01]
      ... Extra 2 through Extra 22 ...
      Extra 23                         [extra23]
    Empty room                         [empty]
```

**Coming ashore's prose** is now:

```text
Fog at the gate.
The door opens.
The bell is silent.
```

Here is the complete set of fixture changes in human terms:

| Change | Identity-aware interpretation |
|---|---|
| Arrival becomes Coming ashore. | The value of title entry `arrival-title` changed. |
| The door sentence changes. | The value of text entry `arrival-body` changed. |
| The prose field key becomes `prose` instead of `body`. | The same `arrival-body` entry changed keys; it was not deleted/recreated. |
| The bell occurrence under Arrival moves to Discovery. | `arrival-shared` has a new owner; its target remains `shared`. |
| Another bell occurrence appears in Discovery. | New occurrence `new-reference` targets `shared`. No endpoint evidence identifies a copy source. |
| Extra 0 becomes Discovery's first child. | The final occurrence order changed. The comparison does not reconstruct the original move commands. |
| An old note disappears. | Node `doomed`, its fields and its incoming child occurrence are removed. |

Discovery now has 27 occurrences, including **three references to one bell
node**, not three independent bell texts. The unchanged `related` reference
still targets node `arrival`, now titled Coming ashore.

The outlines and descriptions above are **human explanation**, not generated
agent output. The following sections show the actual representations.

## 3. One small comparison, rendered three ways

To keep the examples inspectable, select just node `arrival` and ask for the
first comparison fact:

```ts
const { before, after } = snapshots();
const comparison = compare(before, after, {
  scope: { kind: 'nodes', ids: ['arrival'] },
  includeIncomingChildren: false,
});
const result = comparisonPage(comparison, { size: 1, maxBytes: 32_768 });
```

This selects entries owned by Arrival at either endpoint, preserving both sides
when an entry moves away. It does not recursively select its former children.
There are **five facts** in this scope: the prose/key change, child-list order
change, removed note occurrence, relocated bell occurrence and title change.
This first page contains only the prose/key change.

Examples below were obtained from the current fixture and implementation.
Hashes are real, unshortened snapshot/query identities, not placeholders.
They pin these particular fixture versions, not Dolt commit hashes.

### A. Structured JSON

`renderJson(result)` returns a string containing the following object. Only
whitespace is expanded here for readability; the actual serialization is
minified JSON.

```json
{
  "query": "1674854a709a574d1f4c4ee3b6413276c1bb3854246cef1db2666edea0f20617",
  "revisions": [
    "e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61",
    "da9bebdbb15b7d9aa402b633190f5889c2960f846b75151be27b91c0ff3a7aea"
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
        "location": { "nodeId": "arrival", "field": "prose", "label": "Coming ashore" },
        "value": {
          "type": "text",
          "preview": "Fog at the gate.\nThe door opens.\nThe bell is silent.",
          "length": 52,
          "coverage": "complete",
          "handle": {
            "revision": "da9bebdbb15b7d9aa402b633190f5889c2960f846b75151be27b91c0ff3a7aea",
            "entryId": "arrival-body"
          }
        }
      },
      "observation": "changed",
      "valueChanged": true,
      "locationChanged": true
    }
  ],
  "coverage": {
    "state": "paged",
    "total": 5,
    "next": {
      "query": "1674854a709a574d1f4c4ee3b6413276c1bb3854246cef1db2666edea0f20617",
      "offset": 1
    }
  }
}
```

Read this as: "One fact about the selected node is included; four remain."
The text previews are individually complete, but the **comparison page is not**.
`locationChanged` includes field-key changes, not just moves between nodes.
`rootPresence: null` means this is a node-id scope, not a subtree-root check.

The agent can request the remaining facts using the returned cursor:

```ts
comparisonPage(comparison, {
  size: 2,
  maxBytes: 32_768,
  cursor: result.coverage.next!,
});
```

### B. JSON-lines text

`renderAgent(result)` produces exactly these three lines. The long final line
is one complete fact, not a natural-language summary:

```text
GENERATED VIEW {"query":"1674854a709a574d1f4c4ee3b6413276c1bb3854246cef1db2666edea0f20617","revisions":["e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61","da9bebdbb15b7d9aa402b633190f5889c2960f846b75151be27b91c0ff3a7aea"],"collection":"net-endpoint-differences","selection":{"scope":{"kind":"nodes","ids":["arrival"]},"includeIncomingChildren":false,"rootPresence":null},"coverage":{"state":"paged","total":5,"next":{"query":"1674854a709a574d1f4c4ee3b6413276c1bb3854246cef1db2666edea0f20617","offset":1}}}
DATA (JSON-quoted stored values; endpoint facts do not establish original commands):
{"kind":"entry","entryId":"arrival-body","before":{"entryId":"arrival-body","role":"field","location":{"nodeId":"arrival","field":"body","label":"Arrival"},"value":{"type":"text","preview":"Fog at the gate.\nFog at the door.\nThe bell is silent.","length":53,"coverage":"complete","handle":{"revision":"e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61","entryId":"arrival-body"}}},"after":{"entryId":"arrival-body","role":"field","location":{"nodeId":"arrival","field":"prose","label":"Coming ashore"},"value":{"type":"text","preview":"Fog at the gate.\nThe door opens.\nThe bell is silent.","length":52,"coverage":"complete","handle":{"revision":"da9bebdbb15b7d9aa402b633190f5889c2960f846b75151be27b91c0ff3a7aea","entryId":"arrival-body"}}},"observation":"changed","valueChanged":true,"locationChanged":true}
```

The intention is explicit framing and one fact per line. It preserves the same
verbosity inside each fact; it does not yet solve compactness. Separating a
generated header from quoted stored text also does not by itself establish
prompt-injection resistance or model comprehension.

### C. Hybrid structured data plus guidance

The demo constructs this with:

```ts
JSON.stringify({
  data: result,
  guidance: 'Net endpoint facts only; prose and lists have pinned retrieval handles.',
});
```

The agent would actually receive:

```json
{"data":{"query":"1674854a709a574d1f4c4ee3b6413276c1bb3854246cef1db2666edea0f20617","revisions":["e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61","da9bebdbb15b7d9aa402b633190f5889c2960f846b75151be27b91c0ff3a7aea"],"collection":"net-endpoint-differences","selection":{"scope":{"kind":"nodes","ids":["arrival"]},"includeIncomingChildren":false,"rootPresence":null},"items":[{"kind":"entry","entryId":"arrival-body","before":{"entryId":"arrival-body","role":"field","location":{"nodeId":"arrival","field":"body","label":"Arrival"},"value":{"type":"text","preview":"Fog at the gate.\nFog at the door.\nThe bell is silent.","length":53,"coverage":"complete","handle":{"revision":"e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61","entryId":"arrival-body"}}},"after":{"entryId":"arrival-body","role":"field","location":{"nodeId":"arrival","field":"prose","label":"Coming ashore"},"value":{"type":"text","preview":"Fog at the gate.\nThe door opens.\nThe bell is silent.","length":52,"coverage":"complete","handle":{"revision":"da9bebdbb15b7d9aa402b633190f5889c2960f846b75151be27b91c0ff3a7aea","entryId":"arrival-body"}}},"observation":"changed","valueChanged":true,"locationChanged":true}],"coverage":{"state":"paged","total":5,"next":{"query":"1674854a709a574d1f4c4ee3b6413276c1bb3854246cef1db2666edea0f20617","offset":1}}},"guidance":"Net endpoint facts only; prose and lists have pinned retrieval handles."}
```

This is an object containing structured data, **not** `{ "text": "a rendered
graph" }`. It adds guidance but does not condense the result. It is a measured
serialization candidate in the demo, not a separate read API.

## 4. What the client works with

Before any agent serialization, `result` is already a typed
`Page<Difference>`. The client can inspect that same object directly.
`clientComparison(result)` groups it into:

```ts
interface ClientComparison {
  revisions: string[];
  coverage: { state: 'complete' | 'paged' | 'budget'; total: number; next: Cursor | null };
  structural: Difference[];
  prose: TextPair[];
}
```

For the first page above, the following JavaScript object notation shows the
actual adapter result. `result.items[0]` means the **entire fact printed in A**,
not a string, omitted metadata or a new abbreviated wire format:

```js
{
  revisions: [
    "e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61",
    "da9bebdbb15b7d9aa402b633190f5889c2960f846b75151be27b91c0ff3a7aea"
  ],
  coverage: {
    state: "paged",
    total: 5,
    next: {
      query: "1674854a709a574d1f4c4ee3b6413276c1bb3854246cef1db2666edea0f20617",
      offset: 1
    }
  },
  structural: [result.items[0]],
  prose: [
    {
      entryId: "arrival-body",
      before: {
        revision: "e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61",
        entryId: "arrival-body"
      },
      after: {
        revision: "da9bebdbb15b7d9aa402b633190f5889c2960f846b75151be27b91c0ff3a7aea",
        entryId: "arrival-body"
      },
      beforeField: "body",
      afterField: "prose",
      beforeLocation: { nodeId: "arrival", field: "body", label: "Arrival" },
      afterLocation: { nodeId: "arrival", field: "prose", label: "Coming ashore" }
    }
  ]
}
```

The entry appears in **both** groups because it changed text and changed field
key. The groups are not disjoint counts of unique changes.

A structural UI can say "Arrival / body became Coming ashore / prose" from
the historical locations. To open the text difference:

```ts
const client = clientComparison(result);
const pair = openTextPair(client.prose[0]!, before, after);
```

The returned data is:

```json
{
  "entryId": "arrival-body",
  "before": "Fog at the gate.\nFog at the door.\nThe bell is silent.",
  "after": "Fog at the gate.\nThe door opens.\nThe bell is silent."
}
```

Those strings are suitable inputs to a text-diff component. The component could
display the following; this illustration is **not** an implemented UI:

```diff
 Fog at the gate.
-Fog at the door.
+The door opens.
 The bell is silent.
```

No client has to parse agent prose or interpret JSON patch paths to get these
strings. For long prose, preview coverage is `limited`; the same handles resolve
the complete original text, subject to the retrieval byte budget. Larger reads
must use explicit slices. Deleted prose has a before handle and a null after
handle, not an empty string masquerading as a deletion.

## 5. What a move and a new shared occurrence look like

Select node `shared` with `includeIncomingChildren: true`. That asks to include
changes to hierarchy occurrences targeting the bell, even though their owners
are other nodes:

```ts
const relatedChanges = comparisonPage(compare(before, after, {
  scope: { kind: 'nodes', ids: ['shared'] },
  includeIncomingChildren: true,
}));
```

The complete `renderAgent(relatedChanges)` output is:

```text
GENERATED VIEW {"query":"44886fc2e3593494073f3e191f2f872e554aa93b9cdec202e1bdcb3b217ae40e","revisions":["e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61","da9bebdbb15b7d9aa402b633190f5889c2960f846b75151be27b91c0ff3a7aea"],"collection":"net-endpoint-differences","selection":{"scope":{"kind":"nodes","ids":["shared"]},"includeIncomingChildren":true,"rootPresence":null},"coverage":{"state":"complete","total":2,"next":null}}
DATA (JSON-quoted stored values; endpoint facts do not establish original commands):
{"kind":"entry","entryId":"arrival-shared","before":{"entryId":"arrival-shared","role":"occurrence","location":{"nodeId":"arrival","field":"children","label":"Arrival"},"value":{"type":"ref","nodeId":"shared","target":"exists","expansion":"external"}},"after":{"entryId":"arrival-shared","role":"occurrence","location":{"nodeId":"discovery","field":"children","label":"Discovery"},"value":{"type":"ref","nodeId":"shared","target":"exists","expansion":"external"}},"observation":"changed","valueChanged":false,"locationChanged":true}
{"kind":"entry","entryId":"new-reference","before":null,"after":{"entryId":"new-reference","role":"occurrence","location":{"nodeId":"discovery","field":"children","label":"Discovery"},"value":{"type":"ref","nodeId":"shared","target":"exists","expansion":"external"}},"observation":"added","valueChanged":true,"locationChanged":true}
```

The first fact establishes relocation of the **same occurrence**. The second
establishes a **new occurrence**, not the original command that created it.
`target: "exists"` establishes that the bell node exists. `expansion: "external"`
means its content is not expanded inside that value; it does not mean missing.

Notice what this complete two-fact result does **not** say: it is not an
inventory of all bell occurrences. The unchanged `discovery-shared` is absent
because this collection contains changes, not all references.

## 6. Navigation is different from comparison

An agent need not request a diff to find prose. For example:

```ts
const matches = before.search('project', 'Fog at the door.', {
  size: 2, maxBytes: 4_096,
});
renderAgent(matches);
```

The actual text is:

```text
GENERATED VIEW {"query":"f9b45c2943fd87adb9d0c2257292ba09f87587b1ae6fffa342871ab9731f2d4b","revisions":["e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61"],"collection":"search-matches-not-children","selection":{"rootId":"project","literal":"Fog at the door."},"coverage":{"state":"complete","total":1,"next":null}}
DATA (JSON-quoted stored values; endpoint facts do not establish original commands):
{"nodeId":"arrival","label":"Arrival","entryId":"arrival-body","key":"body","from":17,"to":33,"snippet":"Fog at the gate.\nFog at the door.\nThe bell is silent.","text":{"revision":"e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61","entryId":"arrival-body"}}
```

The shared renderer currently prints its endpoint-warning line even for reads;
this is literal implementation output, not specially polished example prose.
The collection name makes clear this is a complete set of **matches**, not a
complete project outline.

Reading the matched range with `before.text(match.text, match.from, match.to)`
returns:

```json
{
  "revision": "e9fd489036623d1671eda68f53c35e6b26e584f3e48c397642677fcfb5dafd61",
  "entryId": "arrival-body",
  "from": 17,
  "to": 33,
  "total": 53,
  "text": "Fog at the door.",
  "coverage": "slice"
}
```

Offsets are UTF-16 code units with an exclusive end. This is explicitly a slice
of a 53-unit field at the **before** snapshot, even after the working story has
changed. There is no need to resend the whole play to retrieve it.

The outline/deep-fragment counterpart is `tree`: choose a root, relative depth
and fields. Selecting the bell through Arrival uses the occurrence path
`["project-act", "act-arrival", "arrival-shared"]` at the before snapshot.
Selecting it through Discovery uses a different path but the same node id.
That is why one universal parent or breadcrumb would be misleading.

## 7. Why not just give both consumers a JSON patch?

The raw patch says which storage properties changed. For example, these are
actual operations from the full fixture patch, extracted without modification:

```json
[
  { "op": "replace", "path": "/entries/extra00-ref/pos", "value": "09" },
  { "op": "replace", "path": "/entries/arrival-shared/pos", "value": "15" },
  { "op": "replace", "path": "/entries/arrival-shared/node_id", "value": "discovery" },
  {
    "op": "replace",
    "path": "/entries/arrival-body/text_value",
    "value": "Fog at the gate.\nThe door opens.\nThe bell is silent."
  },
  { "op": "replace", "path": "/entries/arrival-body/field_key", "value": "prose" }
]
```

This is a **selected excerpt**, not a complete patch. The full baseline is
id-keyed and preserves identity in its paths; it is not an artificially bad
array-index representation. But a recipient still needs the old snapshot to
recover old values, old owners and labels, field types, and logical list order.
The patch alone does not distinguish an author-facing reorder from position-key
maintenance that preserves order.

The shared comparison pays a size cost to supply that context and retrieve
prose lazily. Neither representation proves the original editing commands.

For the **full-project** demo, not the one-item examples above:

| Representation | UTF-8 bytes |
|---|---:|
| Raw patch, 11 storage operations | 860 |
| A. Structured comparison, 10 facts | 5,609 |
| B. Agent JSON-lines framing of those facts | 5,699 |
| C. Hybrid wrapping those facts | 5,703 |

These are not equivalent information payloads: the patch omits context included
in the comparison. They are also not token counts or comprehension scores.
The current framing variants are slightly larger than JSON, not successful
compression schemes.

## 8. What this demonstrates, and what remains undecided

**Demonstrated locally:** the same identity-aware facts can drive client
structural/prose views and agent output; the payload can disclose paging,
projection and text limits; and lazy reads can stay pinned to the correct
endpoint. The client adapter is headless, not a finished graphical UI.

**Not demonstrated:** that these encodings are pleasant or efficient for an
LLM, or that a custom compact notation would preserve comprehension. No live
model evaluation has been run. The human outlines at the start of this document
are illustrations, not a fourth implemented renderer.

The next representation decision is therefore whether to keep this explicit
JSON contract as the agent format or add a genuinely smaller presentation on
top, then test both on the same navigation/change-explanation tasks. We need
not settle that to retain a structured, independently usable client contract.

## Reproducing the examples

The source is [fixture.ts](fixture.ts), [compare.ts](compare.ts),
[read.ts](read.ts) and [render.ts](render.ts). The snippets assume their named
functions have been imported; they are API examples, not standalone programs.
Run the existing full-project demonstration from the repository root:

```powershell
npm.cmd --prefix spikes\graph-representation run demo
```

That command prints the full-project agent comparison and measurements. The
one-item and incoming-reference examples above use the explicit narrower queries
shown in this walkthrough; they are not the demo's default selection.
