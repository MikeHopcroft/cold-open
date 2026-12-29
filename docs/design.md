# ColdOpen: Turn-Based Author–Agent Collaboration on a Versioned Story Graph

*Design document, v1. "ColdOpen" is a working name.*
*This is an evolving discussion of design alternatives and does not represent any formal design decisions, consensus, or booked plan. Concepts in this document should not be used as constraints or requirements or precedent for other design decisions.*

> **Partly out of date.** This document assumes a Dolt database and partners who take turns. [collaboration.md](collaboration.md) has the current design for storage, live editing, versions, and agent work, and takes precedence where the two differ. [alternatives.md](alternatives.md) gives the reasons.
>
> | Sections | Status |
> | --- | --- |
> | 1, 2, 6, 7, 10.2-10.4, 12.2-12.3, 12.5-12.9 | Still useful for goals, the scenario, type guides, agent conduct, and the author's experience. Ignore the rules about whose turn it is. |
> | 4, 5.2-5.3, 8, 10.1, 11, 12.1, 12.4, 13, and the Dolt parts of 15 | Superseded |
> | 3, 5.1, 5.4-5.5, 9, 14 | Superseded in part. In particular, several people can now edit a draft at the same time, which section 14 rules out. |
>
> The word "timeline" has been replaced by "draft" throughout. This document will be revised after the `live-draft` spike.

---

## 1. Motivation

Software developers now work alongside coding agents in a productive loop: the developer explains what they want, the agent explores the codebase, makes changes and explains them, the developer reacts, and the work moves forward turn by turn. Version control makes this safe. Every change is recorded, nothing is lost, and a bad direction can be abandoned by going back to an earlier point.

Creative writers have no equivalent. Their material (research, outlines, ideas, drafts, notes from readers, conversations about the work) is scattered across documents, and AI help usually means pasting fragments into a chat window. The tools that make the developer loop work, git and an IDE, are unfamiliar and present a challenge for non-technical users.

Workshop gives authors that loop in a form that targets creative work:

- **Everything about a project lives in one structured graph**: the manuscript, research, ideas, reader notes, annotations, the type guides that describe the project's structure, and the conversation between author and agent. <mark>We use 'typeguides' before defining the the term.</mark>
- **Author and agent take turns.** Whoever's turn it is reads the whole project, edits it, and commits their changes. Then the other partner continues.
- **Every turn is permanently recorded.** The author can carry on and ask the agent to fix something, or go back to any earlier turn and branch off a new draft. Nothing is ever lost.
- **There is no review gate.** Commits land immediately when a turn completes. Safety comes from history and branching, not from approving each change.
- **The structure belongs to the author** and is free-form. It is shaped in conversation ("organize these beats into scenes") and recorded in type guides that the agent follows.
- **The author never sees git concepts.** They see turns, drafts, notes and "bring in from…".

### 1.1 Design principles

1. **Commit, don't review.** Turns land immediately. History and branching provide the undo.
2. **The project is the context.** The conversation lives in the graph alongside the work, so a draft's state includes what was said.
3. **Structure is data.** Authors never cause database schema changes. Author-defined structure is rows.
4. **Code for mechanics, the model for judgment.** Diffing, scoping, clean merges and validation are deterministic code. Prose conflicts, continuity and organization are the agent's work.
5. **Agents explore; they aren't handed everything.** The agent works like a coding agent, using outline, search and read tools on demand.
6. **Agents avoid regenerating documents** by using targeted search and replace when appropriate.
7. **Symmetry.** The author's client and the agent's tools are two front ends over the same operations and the same in-progress storage (although some operations may be biased/targeted towards a certain partner, e.g. agents are likely to use search & replace more than human authors).

---

## 2. Driving scenario

Maya is writing a literary mystery, *The Salt House*. Rick is her editor. ColdOpen's agent is her writing partner.

1. **Setup.** Maya creates a project and pastes in a mess of material: 40 pages of research on 1920s coastal Maine, a list of 60 story beats, character sketches, and three chapters of manuscript. She ends her turn with the instruction: *"Organize this. Group the beats into scenes, and label each scene with a two-sentence logline."*
2. **Agent turn 2.** The agent reads the project overview, searches the beats, and defines a new **Scene** type guide (fields: `title`, `logline` described as "two sentences, present tense: who wants what, what stands in the way"; children: list of beats, in order). It creates 18 scene nodes, moves the beats under them, writes the loglines, and files the research under a "Research" group with sub-groups by topic. It posts a turn summary: what it did, two beats it couldn't place, and a question about whether the lighthouse keeper's backstory is research or story.
3. **Turn 3.** Maya browses the new outline and is pleased. She renames two scenes, drags a beat to a different scene, and adds a `notes` field to the "Act II" group. She selects a sentence in chapter 2 and annotates it: *"Too on the nose. Hide this clue better."* She ends her turn: *"Draft scene 7 from the beats, in the voice of chapters 1–3."*
4. **Turns 4–16** continue this way. Beta-reader notes arrive and Maya pastes them in as a "Reader notes" group. The agent links each note to the passages it concerns with annotations.
5. **A wrong direction.** Over turns 14–16, Maya and the agent move the murder to Act I. By turn 16 she hates it. She opens the **History**, selects turn 13, and chooses **"Branch from here"**, giving the reason *"Murder stays in Act II; Act I was too rushed."* A new draft starts from turn 13's state. The abandoned draft is still there, read-only, and the agent's next turn is told why Maya branched.
6. **Bringing in Rick's work.** Over the weekend, Rick worked on his own draft and tightened chapter 7's dialogue. Maya chooses **"Bring in from…"**, picks Rick's draft, chapter 7 and "changes since Friday", and hands it to the agent with *"Keep Rick's dialogue but my pacing."* An algorithm merges most of it automatically. The agent resolves the three passages where both edited the same lines, notices that Rick renamed a minor character who is still mentioned under the old name in chapter 9, fixes that, and reports all of it in its turn summary.
7. **Throughout,** Maya can watch the agent's turn as it happens, stop it, and see what any turn changed.

Any implementation of `ColdOpen` must support this scenario end to end.

---

## 3. Glossary

| Term | Meaning |
|---|---|
| **Project** | One body of work (a book or a script). Made up of the manuscript, supporting materials, and a transcript of the conversation and creative process. One Dolt database. |
| **Node** | A unit in the project graph: a dict of fields with a stable id, a node kind, and an optional link to a type guide. |
| **Node kind** | A system-level category stored in `node.kind`: either `content` or one of the system kinds listed below and detailed in §7 (e.g. $message or $turn). Distinct from a type guide and a field's type. |
| **Field** | A key on a node whose value is a scalar, a text reference, a node reference, or a list of those. |
| **Text blob** | Immutable UTF-8 text stored outside Dolt, addressed by its SHA-256. <mark>Should we consider storing text blobs in dolt?</mark> <mark>What is the relationship between text and passage?</mark> |
| **Type guide** | A named `$type` node describing the intended use, fields, children and style of nodes assigned to that guide. Content guides are advisory; read-only system guides describe API-enforced system schemas. |
| **Field type** | The representation of a field value in a type guide. Stored in `entry.type`: `null`, `bool`, `number`, `string`, `text`, `ref`, or `list`. |
| **System kind** | A node kind the system understands and validates: `$project`, `$type`, `$field`, `$annotation`, `$message`, `$turn`. <mark>What is the $field kind?</mark> <mark>Should $annotation be content?</mark> |
| **Content kind** | The node kind `content`, used for author material such as scenes, beats, passages, characters, and research items. Nodes of this kind are called **content nodes** and may link to an advisory type guide. |
| **Partner** | A participant who takes turns: a human member or the agent. <mark>Consider other terms. Team member? </mark> |
| **Turn** | One partner's unit of work. It starts from a snapshot and ends with one commit. |
| **Draft** | A complete, separately editable copy of the whole project, made of a chain of turns (a Dolt branch). Users can branch off a new draft from any earlier turn. |
| **Holder** | The partner whose turn it is on a draft. <mark>Can we come up with a better name?</mark> |
| **Snapshot** | The commit a turn started from. |
| **Bring in** | Copying or merging changes to a scoped part of the graph from another draft into the current one, as a turn. <mark>Can we come up with a better name? Maybe incorporate? Maybe merge?</mark>  |

User-facing language uses only: project, turn, draft, note (annotation), message, type, bring in, branch from here, restore. <mark>consider also 'undo'.</mark> 

In the UI, "type" is shorthand for "type guide", not "node kind".

---

## 4. System architecture

<mark>Check whether there are alignment/spacing issues in the following diagram.</mark> 

<mark>Add an overview paragraph here that explains the key concept of creating a draft, editing, and merging changes back.</mark> 

<mark>I think with Dolt, we may still have the 'immer' concept, where we hydrate the branch into a javascript object, perform edits through immer, then get list of changes to commit to Dolt. If this is still the case, we might want to describe it briefly here. Also, we will need to decide whether we hydrate the entire branch or bring pieces in on demand. If we don't hydrate the entire branch, how do we do search and replace? If we do hydrate the entire branch, do we need to re-index the text? Or is the immuatable blob service the only index? For the IDE analogy, we'd hydrate the tip of the branch and re-index it. Compare with Anthropic Scion approach that doesn't hydrate the entire tree.</mark> 
```
┌──────────────┐        ┌─────────────────────────────────────────┐
│ Author client│◄──────►│            ColdOpen service             │
│ (web app)    │  API   │  ┌──────────────┐   ┌────────────────┐  │
└──────────────┘        │  │ Graph API     │   │ Agent runtime  │  │
                        │  │ (shared ops)  │◄──┤ (durable jobs) │  │
                        │  └──────┬───────┘   └───────┬────────┘  │
                        │         │                   │ LLM       │
                        └─────────┼───────────────────┼───────────┘
              ┌───────────────────┼───────────┬───────┴──────┐
              ▼                   ▼           ▼              ▼
      ┌──────────────┐   ┌──────────────┐ ┌─────────────┐ ┌──────────────┐
      │ Dolt         │   │ Blob store   │ │ Control     │ │ Search index │
      │ sql-server   │   │ (text, SHA)  │ │ plane DB    │ │ (by text SHA)│
      │ 1 db/project │   │              │ │ (Postgres)  │ │              │
      └──────────────┘   └──────────────┘ └─────────────┘ └──────────────┘
```

<mark>Let's discuss the role of the 'control plane'. Also, does it need to be a db?</mark>
<mark>What are some technological options for the full text index? If we organize text by paragraph, will we break full text search across adjacent paragraphs? Do we care?</mark> 

| Component | Holds | Versioned? |
|---|---|---|
| **Dolt** | Graph structure: nodes and fields | Yes: commits, branches |
| **Blob store** | Text content, by SHA-256 | Immutable, never deleted |
| **Control plane** (ordinary Postgres) | Projects, members, drafts, turns, holder state, agent jobs, agent transcripts | No: operational state |
| **Search index** | Full-text and embedding index over text blobs | Keyed by SHA, so version-independent |
| **Graph API** | All reads and writes, validation, turn lifecycle | n/a |
| **Agent runtime** | Runs agent turns as durable jobs, calling the Graph API through tools <mark>What are the durability requirements? Are they reduced somewhat if we use Azure Foundry where the agent loops are run by Azure? </mark> | n/a |

**Rule:** coordination state (who holds the turn, job status) lives in the control plane, never in Dolt. Content and its history live in Dolt and the blob store.

---

## 5. Data model

### 5.1 Nodes and fields

<mark>Consider whether it would be better to just describe the TypeScript types for the nodes, where reference is just object reference. Would this be easier to read and describe?</mark>
The project is a **directed graph of nodes**. A node is a dict of fields. Field values are one of:

| `type` | Meaning | Stored as |
|---|---|---|
| `null` | Explicit null | — |
| `bool` | Boolean | `bool_val` |
| `number` | Double | `num_val` |
| `string` | Short inline text: titles, labels, loglines, tags. Single paragraph, ≤ 1,000 characters | `str_val` |
| `text` | Prose or long text. Reference to a text blob | `text_sha` |
| `ref` | Reference to another node | `ref_id` |
| `list` | Ordered list of values of any type except `list` | header row plus item rows |

**Choosing `string` or `text`:** anything that is prose, may be annotated by text range, or may need a text-level merge is `text`. Short labels and metadata are `string`. The API rejects a `string` longer than 1,000 characters. <mark>Evaluate whether we need the distinction between string and text and how they impact the implementation. Can we annotate short strings like the title?</mark> 

**The hierarchy is just `ref` fields.** By convention, a node's ordered children are in a list field named `children`. Other ref fields express other relationships (`target`, `see_also`, `in_reply_to`). <mark>Are these specific fields expected? Are they useful? Do they add complexity?</mark> A node may be referenced from several places, so the graph is a DAG, not a tree. The API rejects any write that would create a cycle through `children` lists. Cycles through other ref fields are allowed (for example, two research notes that cite each other). <mark>Consider what the hydrated graph looks like as a Javascript object. Can we implement a glom-like path search? How will we present subtrees to agents - will it be JSON? If so, can we represent concepts like null and references in the serialized form?</mark> 

**Node ids** are UUIDv7 strings, generated by whoever creates the node (client or agent service). They are stable for the node's lifetime and **shared across drafts**: the same node on two drafts has the same id. <mark>Explain UUIDv4 vs UUIDv7 characteristics.</mark> 

**List order** uses fractional index keys: strings that sort lexicographically, generated between two neighbors with the `fractional-indexing` algorithm (Greenspan's). Inserting between two items never renumbers the others, so concurrent inserts on different drafts merge cleanly. <mark>How often does Greenspan's need renumbering?</mark> 

### 5.2 Dolt schema

<mark>Do you need a separate Dolt process per database? If so, how does the control plane allocate ports?</mark> 

<mark>Explain 'content', '&#36;project', '&#36;type', '&#36;;field'</mark> 

<mark>Let's discuss the created_turn. Is this just a sequence-in-time number? Is this sufficient for a distributed system that edits DAGs and allows arbitrary branching? Is it a reasonable distributed system practice to have a centrally assigned number (vs say a GUID)?</mark> 

<mark>How are list entries recorded in the 'entry' table?</mark> 

One Dolt database per project. **The author's actions never change this schema.**

```sql
CREATE TABLE node (
  id          CHAR(36)     PRIMARY KEY,           -- UUIDv7
  kind        VARCHAR(32)  NOT NULL,              -- 'content' | '$project' | '$type' | '$field'
                                                  -- | '$annotation' | '$message' | '$turn'
  type_id     CHAR(36)     NULL,                  -- soft reference to a $type node (no FK)
  created_turn INT         NOT NULL,              -- turn number in which it was created
  INDEX idx_node_kind (kind),
  INDEX idx_node_type (type_id)
);

CREATE TABLE entry (
  node_id     CHAR(36)     NOT NULL,
  `key`       VARCHAR(128) NOT NULL,              -- field name
  pos         VARCHAR(64)  NOT NULL DEFAULT '',   -- '' = the field itself; fractional key = list item
  type        VARCHAR(8)   NOT NULL,              -- null|bool|number|string|text|ref|list
  bool_val    BOOLEAN      NULL,
  num_val     DOUBLE       NULL,
  str_val     VARCHAR(1000) NULL,
  text_sha    CHAR(64)     NULL,                  -- SHA-256 hex of the text blob
  ref_id      CHAR(36)     NULL,                  -- referenced node id (no FK: soft)
  PRIMARY KEY (node_id, `key`, pos),
  INDEX idx_entry_ref  (ref_id),                  -- reverse lookup: who points at X
  INDEX idx_entry_text (text_sha),                -- snapshot-scoped search
  CHECK (exactly one value column populated, consistent with type; 'list' and 'null' rows populate none)
);
```
<mark>Since 'pos' is VARCHAR(64), do we need to verify that fractional position keys don't exceed 64 characters?</mark>

**Encoding rules**
- A non-list field is one row with `pos = ''`.
- A list field is one header row (`pos = ''`, `type = 'list'`) plus one row per item (`pos` = fractional key). An empty list is a header row with no items. Removing the field deletes the header and all items.
- References are **soft** (no foreign keys). A reference whose target doesn't exist is *dangling*. The API prevents dangling references on write, except where this document allows detached annotations (§7.3), and the linter reports any that appear.
- Field keys beginning with `$` are **reserved for the system**. Authors and agents cannot create `$`-prefixed keys on content nodes, so author fields never collide with system fields.

**Why fields are rows:** adding a field is an `INSERT`, and every field diffs and merges independently, so one draft renaming a group and another adding `notes` to it merge cleanly. A JSON column per node would turn that into a conflict on the whole cell.

### 5.3 Text blob store

<mark>Consider whether we want the blob store for the first version (vs. inlining text in DOLT).</mark> 

- Content is UTF-8 Markdown with a restricted inline subset (emphasis, strong, links, line breaks). Block structure inside a blob is discouraged (§5.5). <mark>Can the API easily enforce the markdown restrictions?</mark> 
- The address is `sha256(normalized bytes)`, hex-encoded. Normalization: Unicode NFC, `\n` line endings, trailing whitespace trimmed.
- Operations: `put(text) → sha` (idempotent), `get(sha)`, `get_many([sha])`.
- Blobs are immutable and **never deleted** in v1. Orphans from abandoned turns are harmless.
- **Write ordering:** a blob is always stored *before* any Dolt row references it. A crash can leave an orphaned blob, never a dangling SHA.
- Backing store: any object store (S3-compatible). Clients may cache aggressively, since a SHA's content never changes.

### 5.4 Project root

<mark>Is the '&#36;project' node stored in the Dolt tree?</mark> 

Each project has exactly one `$project` node. Its id is recorded in the control plane's `project.root_node_id`. Its fields:

| Field | Type | Purpose |
|---|---|---|
| `title` | string | Project title |
| `children` | list of ref | Author's top-level content (manuscript, research, ideas…); author-defined |
| `types` | list of ref | All `$type` nodes |
| `conversation` | list of ref | All `$message` nodes, in order |
| `turns` | list of ref | All `$turn` records on this draft, in order |

<mark>Should the conversation be represented by 'turns'? Why a separate 'conversation' field? What is inside a turn record anyway?</mark>

<mark>Should annotations also be inside a container at the root, to simplify finding them?</mark>

Annotations are **not** referenced from the root. Each annotation is its own root of the graph and is found by `kind = '$annotation'` or by reverse lookup on its target.

### 5.5 Prose granularity: passages

<mark>Can we annotate a text range that spans multiple passages?</mark>
<mark>Can we search for text that spans multiple passages?</mark> 

Text granularity determines merge quality, annotation precision, diff readability and row counts, so it is fixed by convention:

- Prose is stored as a list of **passage** nodes, typically under a `children` list (for example, Scene → passages).
- **One passage = one paragraph** (a dialogue exchange of a few short lines may stay together). Target ≤ 300 words, hard limit 1,000 words.
- A passage node has node kind `content`, links to the **Passage** type guide (built-in and author-editable), and has a `text` field with type `text`.
- The client's prose editor shows a sequence of passages as one continuous document. Pressing Enter between paragraphs splits a passage into two nodes, and joining paragraphs merges two nodes. **Unchanged paragraphs keep their node ids**: the editor maps paragraphs back to existing passages by position and content similarity, and creates new ids only for genuinely new paragraphs. <mark>Is this as rigid as a content addressable approach where IDs are actually SHAs or is it more of a best effort fuzzy comparison? I had imagined it was more of the former, and that the text editor would convert from passages to text, perform edits, then convert back to passages, computing SHAs for each.</mark>
- The agent's tools follow the same rules (§10.3, `write_prose`). <mark>Should we expose passages to the author and agent or are they just a strategy we use internally to reduce storage issues on long text blocks?</mark>

---

## 6. Type guides

### 6.1 Purpose

The project's structure is the author's and is free-form. **Type guides** record what that structure means, so the agent can work with it consistently. For content, guides are **advisory**: the system never rejects a content write because it doesn't match its guide. Authors usually don't edit guides directly. Instead, they shape them in conversation with the agent, which then updates the guides.

> **Note that node kind, type guide, and field type are separate concepts.** Scene and Passage nodes both have node kind `content`, but link to different type guides. A guide named **Scene** is itself stored as a node with kind `$type`. The `$` prefix identifies a system node kind, not a type-guide name. A field on a node has a type such as `text` or `ref`, independent of the node's kind and guide.

### 6.2 The `$type` and `$field` nodes

<mark>API should enforce unique names.</mark> 

<mark>Is there any advantage to using a subset of JSON schema to define the $type?</mark> 

<mark>Consider documenting these nodes in TypeScript, rather than a table.</mark>

#### 6.2.1 Type Node

| Field | Type | Meaning |
|---|---|---|
| `name` | string | Display name, e.g. "Scene" |
| `summary` | string | One line, shown in the type-guide index |
| `fields` | list of ref → `$field` | Field specs |
| `children_types` | list of ref → `$type` | Type guides expected on nodes in `children`; empty means any |
| `children_note` | string | e.g. "Beats, in story order" |
| `guide` | text | Prose: purpose, style, conventions, examples (Markdown) |
| `examples` | list of ref | Optional example nodes <mark>Are these examples just content nodes?</mark> |
| `system` | bool | True for read-only guides describing API-enforced system kinds; does not require a `$`-prefixed guide name |

#### 6.2.2 Field Node

**Field specs (`$field` nodes).** A type guide describes each field it expects with a separate `$field` node, listed in the guide's `fields` list. Field specs are nodes rather than a JSON blob so that they diff, merge and are edited like everything else in the graph. A `$field` node has these fields:

| Field | Type | Meaning |
|---|---|---|
| `name` | string | The key this field uses on content nodes, e.g. `logline` |
| `type` | string | The type the field is expected to hold: one of the non-list field types in §5.1 (`string`, `text`, `number`, `bool`, `ref`, `null`). For a list, write `list:` followed by the expected item type, e.g. `list:ref` for a list of node references <mark>Note that we must disallow ':' in field-type names. This shouldn't be a problem, since they are not user-defined.</mark> |
| `description` | string | What goes in the field, written for the agent and shown to the author |
| `expectation` | string | `expected` or `optional`; see below |

**`expectation`** is a soft "required" flag: it records whether nodes assigned to this guide should normally have the field, without enforcing it.
- **`expected`:** the field should usually be present. When a node assigned to this guide lacks it, the linter (§6.5) reports the gap, the agent considers filling it when relevant to the author's request, respecting instructions to leave it absent, and the client shows an empty placeholder for it in the node view. Placeholders are display-only: they do not create stored fields, and the field remains missing until explicitly populated.
- **`optional`:** the field may be left out, and the linter does not report its absence. If present, it is still checked for field-type mismatches.

The `expectation` field is deliberately not called `required`. Content type guides are advisory (§6.1): the API never rejects a content write because an expected field is missing, so an author can create a scene before writing its logline, or decide some scenes don't need one. Required fields on system kinds (§7) are enforced separately, by the API's schemas, not by `expectation`.

For content type guides, `list:<type>` is advisory: it describes the item type the guide expects, not a storage restriction. Storage permits mixed-type lists (§5.1); the linter reports items that don't match the guide. Nested lists are unsupported.

Here's an example of the field specs of the **Scene** type guide in the driving scenario:

| name | type | description | expectation |
|---|---|---|---|
| `title` | `string` | Short scene name | expected |
| `logline` | `text` | Two sentences, present tense: who wants what, what stands in the way | expected |
| `notes` | `text` | Author's working notes | optional |
| `children` | `list:ref` | Beats, in story order | expected |

For example, the linter's illustrative warning "12 Scenes have no logline" (§6.5) comes from the `logline` spec being `expected`.

Content nodes link to their type guide by storing the id of its `$type` node in their `node.type_id` column. A content node with no assigned guide (`type_id = NULL`) is fine.

### 6.3 Built-in type guides (created with every project)

These are type-guide names, not node kinds or field types.

**Content guides (advisory):**
- **Passage:** a `text` field with type `text`; see §5.5.
- **Group:** `title` (string), optional `notes` (text), `children`. The default guide for author-made groupings. <mark>What are 'title' and 'notes' for? How do 'notes' differ in scenario from annotations?</mark> <mark>Should we even have a built-in group node? Why?</mark>

**System guides (read-only):**
- **Annotation**, **Message**, **Turn record:** describe the API-enforced schemas for node kinds `$annotation`, `$message`, and `$turn`, respectively (§7).

<mark>Is there any way to inform the agent that certain nodes are read-pnly?</mark>

Authors (through the agent) may edit the advisory built-in guides. System guides are read-only.

### 6.4 Type-guide workflow

The author's request *"organize these beats into scenes and label each scene with a two-sentence logline"* leads to one agent turn that:
1. Creates or updates the **Scene** type guide, stored as a `$type` node (fields `title`, `logline`; children assigned to the Beat guide; guide prose for the logline style).
2. Creates the Scene nodes, moves the beats under them, and writes the loglines.
3. States in its turn summary that it defined or changed a type guide, so the author can adjust it in conversation ("make loglines one sentence").

When a guide changes, nodes that already exist may no longer match it. The agent decides whether to update them now or as it goes, and says which in its turn summary. The linter (§6.5) tracks what's left.

The agent should **propose** a type guide when it sees a recurring shape (for example a dozen nodes with `name` and `motivation`, which suggests a Character guide) and mention the proposal in its turn summary instead of applying it silently.

### 6.5 Linter (soft validation)

A deterministic check of a snapshot, run at the start of every agent turn (its report goes into the agent's context) and available to the client as "Project health". It reports:
- Fields marked `expected` that are missing, grouped by type guide ("12 Scenes have no logline").
- Field-type mismatches against field specs.
- Children whose assigned type guide isn't in `children_types`.
- Dangling references and detached annotations.
- Passages over the word limits.
- `$type` nodes that no content node uses as its guide.

The linter never blocks a write.

---

## 7. System kinds (enforced)

The API validates these on every write from either partner and rejects invalid writes with a structured error.

### 7.1 `$message` (conversation)

<mark>Does a message have an id? Why not?</mark> 
<mark>Consider documenting in Typescript</mark> 

| Field | Type | Rule |
|---|---|---|
| `author` | string | Partner id: member id or `agent` |
| `body` | text | Required |
| `turn` | number | Turn number it was posted in |
| `role` | string | `instruction` \| `summary` \| `reply` \| `system` <mark>Do these roles map to typical agent APIs?</mark>|
| `in_reply_to` | ref → `$message` | Optional <mark>Do we need this field? Why?</mark> |
| `about` | list of ref | Nodes discussed, shown as links in the client <mark>How will we reconcile these with inline references (embedded in markdown text)? How do inline references work anyway? reference tag? What is the identifier? Can we reference from an older version? Or are all references updated during each turn?</mark>|

Messages are appended to `$project.conversation`. Every agent turn must end with exactly one `summary` message. <mark>Are other messages status updates from the agent while it works?</mark> A human's handoff with instructions creates an `instruction` message. `system` messages are written by the service, for example when a draft is branched (§8.5). <mark>Do we really want system messages, or should the agent make a tool call to get the summary of the last turn (branch from id, diffs, etc.)?</mark>

### 7.2 `$turn` (turn record)

<mark>Consider documenting in TypeScript.</mark> 
Fields: `number` (number), `partner` (string), `partner_kind` (`human` | `agent`), `summary` (ref → `$message`, optional for human turns), `brought_in` (string, a JSON description of any bring-in, §9). <mark>Isn't 'brought_in' a little specific to add to the turn? What about all of the other activities that a turn might do? Why is brought_in so special?</mark> Written by the service when a turn commits, and appended to `$project.turns`. Duplicating the turn record into the graph means the agent can read the project's history with ordinary graph tools.

### 7.3 `$annotation` (notes)

An annotation is **not special structurally**: it is a root of the graph that points at what it's about. It exists from the commit that added it until a commit removes it.

| Field | Type | Rule |
|---|---|---|
| `target` | ref | Required. The annotated node; follows that node through edits <mark>Can we tag a sequence? (e.g. beats 5-7, or paragraphs 1-2?)</mark>  |
| `body` | text | Required. The note |
| `author` | string | Required. Partner id |
| `seen_text` | text | Optional. The target's text SHA at the time of writing; pins what was seen |
| `quote` | string | Optional. The exact annotated phrase, for range notes |
| `prefix` / `suffix` | string | Optional. Up to 32 characters of context either side of `quote`, for re-anchoring |
| `resolved` | bool | Optional. Author marked it done |
| `tags` | list of string | Optional. e.g. `reader-note`, `todo` <mark>Are the tags user-defined?</mark>  |

**Semantics**
- **Follows:** `target` is a node id, so the note follows the node across edits, moves and regroupings.
- **Staleness:** if `seen_text` is set and differs from the target's current `text` SHA, the note is *stale*. The client shows a "text changed since this note" badge, and can show the old text, fetched by `seen_text`.
- **Range anchoring:** the client re-finds `quote` in the current text using `prefix` and `suffix`, exactly first, then fuzzily. If it can't be found, the note attaches to the whole node and is marked "passage changed". <mark>Can we do this more deterministically during edits? CodeMirror should be able to update impacted annotations. API functions like replace should be able to do the same.</mark>
- **Target deleted:** the note is kept and becomes **detached**. It appears in a "Detached notes" list, can be re-targeted or deleted, and the linter reports it. (This is the one permitted dangling reference.)
- **What the annotator saw**, if `seen_text` wasn't recorded, can be recovered from history: the commit that added the annotation row (`dolt_diff`), read `AS OF` that commit.
- **Annotations made on two drafts** both survive a bring-in as separate rows, never conflicting.

---

<mark>Have not reviewed in detail beyond this point.</mark>

## 8. Turns and drafts

### 8.1 Concepts

- A **draft** is a Dolt branch named `draft/<draft_uuid>`. Each project starts with one draft, "Main".
- Within a draft, history is **linear**: one commit per turn, with no merge commits. <mark>But note that history is a DAG because of branches.</mark> 
- A **turn** is one partner's unit of work. It starts from the draft's head commit (its **snapshot**), happens on its own **turn branch** `turn/<turn_uuid>` created at that snapshot, and ends with exactly one Dolt commit.
- Each draft has exactly one **holder** at a time: the partner allowed to open a turn. Holder state lives in the control plane.

### 8.2 Control plane tables (Postgres)

```sql
project(id, name, dolt_database, root_node_id, created_at)
member(id, project_id, user_id, display_name, role)          -- role: owner | collaborator | viewer
draft(id, project_id, name, dolt_branch, head_commit, head_turn_number,
      parent_draft_id, fork_commit, fork_turn_number, fork_reason,
      holder_kind, holder_id, status)                       -- status: active | archived
turn(id, draft_id, number, partner_kind, partner_id, base_commit,
     dolt_branch, status, result_commit, started_at, ended_at)
     -- status: open | committed | diverged | abandoned
agent_job(id, turn_id, status, instruction_message_id, transcript_ref,
          step_count, token_usage, last_heartbeat, error)
member_view(member_id, project_id, current_draft_id)
```

### 8.3 Turn lifecycle

<mark>Let's discuss concurrency here. Possibly every session (browser tab, agent) will be in its own branch. On commit, we will detect whether there have been commits since our branch. User can ask agent to merge branches when necessary.</mark>

**Open a turn** (only the draft's holder may):
1. Read `draft.head_commit` → `X`.
2. Create Dolt branch `turn/<uuid>` at `X`.
3. Insert `turn(status='open', base_commit=X, number=head_turn_number+1)`.
4. Return the snapshot (`X`) and the turn id.

**During the turn:** every write the partner makes runs as a SQL transaction against the turn branch (§11.2). SQL `COMMIT` saves it durably in the turn branch's working set, which is not yet part of the history. Reads use the turn branch, so a partner sees their own edits.

**End the turn** (all of the following happen under a row lock on the `draft` row: `SELECT … FOR UPDATE`):
1. The service writes the `$turn` record node (and, for agent turns, checks that a `summary` message exists).
2. `CALL dolt_add('-A')`, then `CALL dolt_commit('-m', <metadata JSON>, '--author', '<Name> <id@ColdOpen>')` on the turn branch → commit `C`.
3. **Compare-and-swap:** if `draft.head_commit == X`, fast-forward the draft branch to `C` (`dolt_merge` of the turn branch into the draft branch, which must be a fast-forward), set `head_commit = C`, increment `head_turn_number`, set `turn.status='committed'`, and delete the turn branch.
4. If `head_commit != X` (the draft moved; normally impossible thanks to the holder rule, but possible after an admin action or a race), **don't merge**. Create a new draft at `C` named "<partner>'s turn N (diverged)", set `turn.status='diverged'`, and notify the partner. Collisions are harmless and visible, and never interleave two turns.
5. Pass the holder to the next partner (§8.4).

**Commit metadata JSON** (the Dolt commit message): `{"turn_id", "turn_number", "draft_id", "partner_kind", "partner_id", "summary_message_id", "brought_in"}`, plus a human-readable first line, e.g. `Turn 14 (agent): Drafted scene 7`.

**Abandon a turn:** delete the turn branch, set `turn.status='abandoned'`, and keep the holder.

### 8.4 Handoff rules

- **Human ends turn with an instruction** ("Hand to agent"): the client posts an `instruction` message during the turn, the turn commits, the holder becomes `agent`, and an agent job starts. <mark>We need to separate committed (author takes last turn or is making changes available to co-authors without asking agent to do work) from hand off to agent. It seems we hand off by pressing 'enter' in the conversation textarea.</mark>
- **Human ends turn without an instruction** ("Save"): the turn commits and the same human immediately holds a new turn. This acts as a save point.
- **Agent ends turn:** the turn commits and the holder returns to the human who gave the instruction.
- **Several humans on one draft:** they take turns too. The owner can pass the holder to any member. A member who wants to work independently branches their own draft (that's what Rick does in the scenario).
- **Stop:** while the agent holds the turn, the author can press **Stop**. The agent job is cancelled at its next step, and the author chooses **Keep what it did** (the service commits the working set with a service-written summary, "Stopped by author after N steps: …") or **Discard** (the turn is abandoned). The default is Keep. The holder returns to the author.

### 8.5 Going back: branch from here

From the History view the author picks any committed turn N on any draft and chooses **Branch from here**:
1. Create a new draft branch at turn N's commit. Record `parent_draft_id`, `fork_commit`, `fork_turn_number = N`, and `fork_reason` (an optional prompt: "Why are you going back?").
2. Open a turn for the author on the new draft and write a `system` message: "Branched from turn N of *<draft>*. Reason: <reason>." It becomes part of this draft's conversation, so the agent's next turn sees it.
3. Switch the author's `member_view.current_draft_id` to it.

The old draft is untouched and stays fully browsable. **Turn numbers continue from the fork point**: the first new turn is N+1, and the UI distinguishes drafts by name ("Turn 14 · Murder-in-Act-II").

Drafts are named automatically ("Branch from turn 13, Dec 2") and can be renamed or archived. **Archived drafts keep their branches.** Draft branches are never deleted in v1, so their history is never garbage-collected.

**"Fix it going forward"** needs no feature: it's just the next turn with an instruction.

### 8.6 Carrying lessons across drafts

Because the conversation lives in the graph, a new draft starting at turn 13 doesn't contain the conversation from turns 14–16. The client offers **"Bring note over…"** on any message or annotation from another draft: it copies that node (new id, `system` message noting where it came from) into the current draft. The agent's start-of-turn context also includes the branch reason (§10.2).

---

## 9. Bring in from another draft

Bringing in copies or merges changes to **a scoped part of the graph** from another draft into the current one. It is **not** a git merge or cherry-pick. It always runs **as part of a turn**, by either partner.

**Inputs**
- `source_draft`
- `scope`: one or more node ids; the scope is each node's subtree through `children` lists, plus annotations targeting nodes in it
- `range`: `from_commit` and `to_commit` on the source draft. The client's picker offers presets ("everything", "changes since <date>", "turns 31–38", "<member>'s changes since <date>"), which resolve to commits through the control plane and `dolt_log` metadata. Without a `from_commit`, the default base is the common ancestor of the two drafts (`dolt_merge_base`).
- `mode`: `replace` | `merge`

**Mode `replace`: "Use their version"**
Make the scope in the current turn match the scope as of `to_commit`. Nodes and entries are copied and nodes missing from the source are removed from the scope's lists. This never conflicts.

**Mode `merge`: "Bring in their changes"**
A three-way merge per entry, with base = scope as of `from_commit`, theirs = as of `to_commit`, ours = the current turn branch:
1. Compute the scope in all three versions, using the hydration query (§11.3) against each revision.
2. For each `(node_id, key, pos)`:
   - unchanged in theirs → keep ours;
   - changed only in theirs → take theirs;
   - changed in both, identical → take it;
   - changed in both, different → **conflict**.
3. A conflict on a `text` field first tries **diff3 on the text** (fetch the three blobs). If the edits don't overlap, the merged text becomes a new blob and the field is resolved. Otherwise it stays a conflict holding base, ours and theirs.
4. Conflicts on structure (both drafts regrouped the same children differently) and on non-text scalars stay as conflicts.
5. Nodes created in theirs come in with their ids. Nodes deleted in theirs are removed from ours only if ours didn't change them; otherwise that's a conflict.

**Output:** the change set applied to the turn branch, plus a list of unresolved conflicts, each with `node_id`, `key`, `pos`, `base`, `ours`, `theirs` and the node's path. Until a conflict is resolved, its field keeps "ours".

**Resolving:** in the client, a side-by-side view per conflict (Ours / Theirs / Edit). For the agent, the `resolve_conflict` tool (§10.3).

**Recorded in** the `$turn` record's `brought_in` field and in the turn summary: source draft, scope, range, mode, counts merged automatically vs. resolved manually.

---

## 10. The agent

### 10.1 Runtime

- Each agent turn is a **durable job** (`agent_job`) run by a workflow engine (Temporal or equivalent) or by a job runner that saves its state after every step. A crash or deploy resumes the job from its last completed step. <mark>Do we really need a workflow engine like Temporal? Why if we're using Azure Foundry agents with internal agent loops?</mark>
- **The agent's DAG edits** are saved in the turn branch's working set as each tool call completes. **Its own state** (model transcript, plan, tool-call log) is stored with the job (`transcript_ref` to object storage). Only the turn summary and annotations enter the graph.
- **Limits per turn** (configurable): max steps (default 200), max tokens, max wall time (default 30 min). On reaching a limit, the agent must write a summary and end the turn.
- The author can watch an agent turn live: the client polls or subscribes to the turn branch's working set and the job's step log (§12.7).

### 10.2 Start-of-turn context

The runtime assembles this deterministically and gives it to the model before its first step:
1. **System prompt:** the agent's role, the turn rules (§10.4), and the tool list. <mark>Won't the agent get the system prompt at the beginning of the conversation, rather than at each turn?</mark>
2. **Project overview:** title; top-level outline to depth 2 (titles and type-guide names only); counts by type guide.
3. **Type-guide index:** each guide's name, summary and field names. Full guides are loaded on demand with `get_types`.
4. **Recent conversation:** the instruction message for this turn, plus the last 20 messages (longer ones truncated to 500 words, with ids so the agent can read them in full).
5. **Draft context:** draft name, turn number, and, if this is the first agent turn after a branch, the branch reason and fork point.
6. **Linter report** (§6.5), summarized.
7. **Last turn's changes:** a structural summary of what the previous turn changed (nodes added, removed, moved, fields changed), from `diff`.

### 10.3 Tools (the agent's view of the Graph API)

All tools act on the agent's open turn branch. Reads see the agent's own uncommitted edits. Every write is validated and atomic. Errors are structured (`code`, `message`, `node_id`) so the model can correct itself.

**Reading and exploring**
| Tool | Description |
|---|---|
| `get_outline(node_id, depth=2, fields=["title","logline"])` | Subtree structure: ids, assigned type guides, chosen string fields, child counts. No text bodies. |
| `read_nodes(ids, include_text=true)` | Full fields of each node, with text blobs resolved (truncated at 5,000 words, with a flag). |
| `read_text(shas)` | Text blobs by SHA (also for the old text of stale annotations). |
| `search(query, scope_node_id?, types?, kinds?, mode="hybrid", limit=20)` | Full-text and semantic search over this snapshot (§11.5), filtered by type guides (`types`) and node kinds (`kinds`). Returns node ids, paths and snippets. |
| `find_references(node_id)` | Nodes and annotations that reference this node. |
| `get_types(ids_or_names)` | Full type guides. |
| `lint(scope_node_id?)` | The linter report. |
| `history(node_id, limit=10)` | Turns that changed this node, with partner and summary line. |
| `diff(from_turn, to_turn, scope_node_id?)` | Structural and text changes between two turns on this draft. |
| `list_drafts()` | Drafts with names, heads, fork points. |

**Writing**
| Tool | Description |
|---|---|
| `apply_ops(ops)` | Atomic batch of operations (below). The main write tool. |
| `write_prose(parent_id, text, mode="replace"\|"append", passage_type?)` | Splits Markdown prose into paragraphs and updates the parent's passage list, keeping ids for unchanged paragraphs (§5.5). |
| `annotate(target_id, body, quote?, tags?)` | Creates an annotation, filling in `seen_text`, `prefix` and `suffix` automatically. |
| `post_message(body, about?, in_reply_to?)` | Adds a `reply` message during the turn (questions, interim notes). |
| `define_type(spec)` / `update_type(id, spec)` | Creates or updates a `$type` and its `$field` nodes from a single JSON spec. |
| `bring_in(source_draft, scope, range, mode)` | §9. Returns counts and unresolved conflicts. |
| `resolve_conflict(conflict_id, value)` | Resolves one conflict; for text, `value` is the merged prose. |
| `end_turn(summary, questions?)` | Writes the summary message and ends the turn. Required. |

**`apply_ops` operations**
```
create_node {id?, type?, fields: {key: value}}        # id optional; generated if absent
set_field   {node_id, key, value}                     # value: JSON scalar | {"text": "..."} | {"ref": id} | [values]
delete_field{node_id, key}
list_insert {node_id, key, value, after?: pos|null, before?: pos|null}
list_move   {node_id, key, pos, after?/before?, to_node_id?, to_key?}   # moves between lists too
list_remove {node_id, key, pos}
set_type    {node_id, type_id|null}
delete_node {node_id, cascade: "orphans"|"none"}
```
- `{"text": "..."}` values are stored to the blob store by the service before the Dolt write; the agent never handles SHAs for new text.
- `delete_node` removes the node's entries and all references to it. With `cascade: "orphans"`, children that are no longer referenced anywhere are deleted too, recursively. Annotations targeting deleted nodes become detached (§7.3).

### 10.4 Agent conduct (encoded in the system prompt)

1. Explore before editing: use outline, search and read. Don't guess at structure.
2. Follow type guides. When the request implies a new or changed structure, update the type guide in the same turn, and say so.
3. Keep turns focused on the instruction. Don't make unrequested sweeping changes. Offer them in the summary.
4. Never rewrite prose that wasn't part of the task. Edit only the passages that need it.
5. Use deterministic tools for mechanical work (`bring_in`, `write_prose`). Use judgment only for conflicts, continuity and content.
6. After a bring-in, read the affected nodes and check continuity (names, facts, chronology). Fix or annotate inconsistencies.
7. Record uncertainties as questions in the summary or as `todo` annotations. Don't silently pick an interpretation that would be hard to reverse.
8. End every turn with `end_turn`, giving: what changed (with node links), decisions made, type-guide changes, open questions.

---

## 11. Dolt usage

### 11.1 Layout

- One Dolt `sql-server` cluster. One database per project, named `p_<project_uuid>`.
- Branches: `draft/<draft_uuid>` (kept forever in v1) and `turn/<turn_uuid>` (deleted when the turn commits or is abandoned). The number of live branches is roughly the number of drafts plus open turns.

### 11.2 Session discipline

- The service uses a connection pool. **Never use `USE` or `dolt_checkout` on pooled connections.** Every query names its revision by qualifying tables with the revision database: `` `p_<id>/turn/<uuid>`.node ``. (Branch names contain `/`, so they must be backtick-quoted; verify quoting against Dolt's docs, and if it causes problems, use branch names without `/`.)
- Reads of a fixed snapshot use the commit hash as the revision (`` `p_<id>/<commit_hash>` ``), which is read-only.
- Each Graph API write is one SQL transaction on the turn branch. SQL `COMMIT` saves it durably in the branch's working set. `dolt_commit` happens only at end of turn.

### 11.3 Hydration query

<mark>Do we still want to use a CTE here vs. just brining down the tables?</mark>
Loads all structure (no text) of a subtree for a given revision:

```sql
WITH RECURSIVE sub(id) AS (
  SELECT :root_id
  UNION                                    -- DISTINCT: shared nodes once; terminates on cycles
  SELECT e.ref_id
  FROM sub
  JOIN `<rev>`.entry e ON e.node_id = sub.id
  WHERE e.type = 'ref' AND e.`key` = 'children'
)
SELECT n.id, n.kind, n.type_id, e.`key`, e.pos, e.type,
       e.bool_val, e.num_val, e.str_val, e.text_sha, e.ref_id
FROM sub
JOIN `<rev>`.node  n ON n.id = sub.id
LEFT JOIN `<rev>`.entry e ON e.node_id = n.id
ORDER BY n.id, e.`key`, e.pos;
```

Plus, if requested, annotations in scope: `SELECT … FROM node JOIN entry … WHERE kind='$annotation' AND key='target' AND ref_id IN (sub)`.

**Rules:** keep only `id` in the CTE (adding depth or a path would defeat DISTINCT); recurse only through `children` (other refs are loaded but not followed). For whole-project loads it may be faster to select all rows of `node` and `entry` and assemble them in memory. Benchmark both (§15).

**Assembly:** build a map from id to node object, filling in fields and lists in `pos` order. References to nodes inside the loaded set become shared object references, so the DAG stays a DAG in memory.

### 11.4 History and diff queries

- Turn history: `dolt_log` on the draft branch, metadata parsed from the commit messages; the `$turn` nodes mirror it.
- A node's history: `dolt_history_entry` filtered by `node_id`, grouped by commit.
- Diff between turns: `dolt_diff('<commitA>', '<commitB>', 'entry')` and the same for `node`, filtered to the scope's ids, then shown as structural changes plus text diffs (from the blob pairs).

### 11.5 Search

- The search index is keyed by **text SHA** and holds full-text (BM25) and embedding vectors. Each blob is indexed once, when it's stored. Index `string` values too, keyed by `sha256(string)`.
- To search a snapshot: query the index for candidate SHAs, then keep those referenced in that revision (`SELECT node_id, key FROM <rev>.entry WHERE text_sha IN (…)`, and the equivalent for strings). Search over any past turn or draft works the same way.
- Results return node id, path (ancestry titles) and snippet.

### 11.6 Garbage collection

- Turn branches are deleted after commit. Draft branches are kept, so all committed turns stay reachable.
- Abandoned turn branches are deleted; their commits (if any) may be collected by Dolt's GC.
- Blobs are never deleted in v1. A future mark-and-sweep would scan `text_sha` across all retained branches' histories.

---

## 12. Author client

A web app. All operations go through the Graph API. Terminology follows §3.

### 12.1 Local model and sync

- On opening a project or draft, the client hydrates the structure into memory (§11.3) and fetches text blobs lazily, caching them by SHA in IndexedDB.
- Edits use **immutable updates with structural sharing** (Immer). `produceWithPatches` creates patches, which the client converts into `apply_ops` batches.
- **Edit sync:** during the author's turn, pending operations are sent to the turn branch at most every 3 seconds, on blur, and before ending the turn. The local state survives reloads (IndexedDB) and replays unsent operations. The author's in-progress work is therefore durable on the server, available on other devices, and visible to watchers, just like the agent's.
- An Immer copy of an ancestor in memory doesn't produce a database write. Only nodes whose own entries changed are written, because references are by id.

### 12.2 Browse

- **Outline pane:** a tree of the project starting at `$project.children`, showing each node's title (or first words of text) and a badge with its type-guide name, and for guides that mark a summary field (like `logline`), that field underneath. Drag-and-drop to move or regroup. Shared nodes (more than one parent) are marked.
- **Node view:** the selected node's fields, rendered by field type, with fields ordered by its type guide and unknown fields after. Missing `expected` fields show empty, display-only placeholders; these do not create stored fields, and the fields remain missing until explicitly populated (§6.2). Prose subtrees (passages) render as a continuous document.
- **Type-guide index** (shown as "Type index" in the UI): each guide's name, summary and prose (read-only), plus "Ask the agent to change this type…", which prefills an instruction.

### 12.3 Search
A single search box (hybrid full-text and semantic) with filters by type guide, subtree and node kind (`content`, `$annotation`, `$message`, shown as content, notes, messages). Results show the path and a snippet. "Search in another draft" is available.

### 12.4 Edit
- Edit any field. Add a field (pick key and type). Remove a field.
- Group selected nodes ("Group…" creates a Group node and moves the selection into its `children`). Ungroup. Move. Delete (with "also delete contents not used elsewhere?").
- Prose editor following the passage rules (§5.5).
- Edits are possible only while the author holds the turn. Otherwise the client is read-only and shows who holds the turn.

### 12.5 Annotate
- Select text → **Add note** (records `quote`, `prefix`, `suffix`, `seen_text`), or annotate a whole node.
- Notes appear in the margin. Badges show stale and "passage changed" notes. A "Detached notes" list. Resolve or unresolve. Filter by tag (`reader-note`, `todo`) and author.
- Notes can be added only during the author's turn, like any edit.

### 12.6 Conversation
- A conversation panel showing `$project.conversation` for the current draft, with messages linked to the nodes they're `about` (clicking jumps to them).
- The turn bar: **Hand to agent** (instruction box) | **Save** | **Abandon changes**.

### 12.7 Watching the agent
While the agent holds the turn, the client shows a live activity feed (from the job's step log: "Reading Chapter 3…", "Created 18 Scenes", "Defining Scene type") and refreshes the outline from the turn branch working set every few seconds, highlighting changed nodes. **Stop** is always visible (§8.4).

### 12.8 Drafts and history
- **History view:** a tree of turns across all drafts (forks drawn as branches). Each turn shows partner, time and summary first line. Selecting a turn offers **View project at this turn** (read-only browse of that snapshot), **What changed** (diff from the previous turn), **Branch from here**, and **Compare with current**.
- **What changed** for the last turn appears automatically when the author's turn starts after an agent turn: a dismissible overview of structural changes and changed passages with inline text diffs. It's informational, not a gate.
- **Node history:** in any node view, "History" lists the turns that changed it, with diffs.

### 12.9 Bring in from…
A dialog: source draft → scope (pick nodes in that draft's outline) → range preset → mode (**Use their version** / **Bring in their changes**) → then either **Do it myself** (runs in the author's turn and shows the conflict resolver) or **Ask the agent** (hands off with a prefilled instruction such as "Bring in Rick's chapter 7 changes since Friday; keep my pacing").

---

## 13. Graph API (shared by client and agent)

Both front ends call the same service operations. The agent tools in §10.3 are thin wrappers. Representative HTTP/JSON surface:

```
POST /projects/{p}/drafts/{d}/turns                    → open turn {turn_id, base_commit}
POST /turns/{turn}/ops            {ops:[...]}          → apply_ops (atomic)
POST /turns/{turn}/prose          {parent_id,text,mode}
POST /turns/{turn}/annotations    {...}
POST /turns/{turn}/messages       {...}
POST /turns/{turn}/bring-in       {...}                → {applied, conflicts[]}
POST /turns/{turn}/conflicts/{c}  {value}
POST /turns/{turn}/end            {summary?, handoff: "agent"|"self", instruction?}
POST /turns/{turn}/abandon
POST /turns/{turn}/stop           {keep: bool}         (agent turns)
GET  /revisions/{rev}/outline?root=&depth=&fields=
GET  /revisions/{rev}/nodes?ids=
GET  /revisions/{rev}/search?q=&scope=&types=
GET  /revisions/{rev}/references/{node}
GET  /revisions/{rev}/lint?scope=
GET  /blobs/{sha}   POST /blobs                         (put → sha)
GET  /projects/{p}/drafts                              (tree with fork points)
POST /projects/{p}/drafts         {from_turn_id, reason}   → branch from here
GET  /drafts/{d}/turns   GET /diff?from=&to=&scope=
GET  /nodes/{id}/history?draft=
```
`{rev}` is a turn id (its working state), a draft id (its head), or a commit hash.

**Validation applied to every write:** reserved `$` keys; system kinds against their schemas; `string` length; no `children` cycles; reference targets exist (except detached annotations); the partner holds the turn; the turn is open.

---

## 14. Non-goals for v1

- Real-time co-editing by several people inside one turn (CRDTs). Turn-taking is the collaboration model.
- A review or approval step before commits.
- Git-style merges of whole drafts. Bring-in is scoped and per node.
- Enforced schemas for author content.
- Deleting blobs or garbage-collecting drafts.
- Importing or exporting manuscripts beyond plain Markdown export of a subtree (that should come soon after v1).

---

## 15. Risks, open questions and validation plan

**Verify before building (Dolt behaviors this design relies on):**
1. Revision-database qualified table names with branch names containing `/`, and commit-hash revisions, inside recursive CTEs.
2. Working-set durability on a branch across SQL `COMMIT`s under `sql-server`, and behavior when two connections write the same branch.
3. Fast-forward merge of a turn branch into a draft branch via `dolt_merge`, and branch deletion afterwards.
4. Performance and filtering of `dolt_diff` and `dolt_history_*` for a scoped set of ids.
5. GC behavior for commits reachable only from deleted branches.

**Performance prototype (1–2 weeks):** load a real 100k-word manuscript plus research at paragraph granularity (about 3–5k passages, 50–100k entry rows); simulate 200 turns of mixed agent edits; measure hydration (subtree and whole project), `apply_ops` latency, end-of-turn commit, diffs between turns, a merge-mode bring-in of a 40-passage chapter, and snapshot-scoped search. Targets: hydration of the whole project under 1 s; `apply_ops` under 150 ms at p95; end of turn under 2 s.

**Product questions to test with writers:**
- Is paragraph-level granularity right, or are passages too fine for some styles (poetry, screenplay)?
- Do writers understand drafts, branching from a turn, and bringing in?
- How big should agent turns be before reviewing "What changed" becomes a burden? Tune the default step limits and agent conduct accordingly.
- When should the agent propose type guides versus wait to be asked?

**Known risks:** depending on a single vendor for Dolt (mitigated by the Apache 2.0 license and by the Graph API isolating Dolt behind a stable interface); weaker agent consistency over long projects (mitigated by type guides, the linter and turn summaries); bring-in edge cases with structural conflicts (start by surfacing them as conflicts for humans or the agent).

### 15.1 Conditional adoption checklist: Hydrate -> Immer -> Persist

The [Hydrate -> Immer -> Persist spike](../spikes/hydrate-immer-persist/README.md)
proposes a normalized, JSON-compatible editing state and stable entry-row ids.
The logical graph is represented by an id-keyed node dictionary with explicit
references, so the JavaScript state remains a tree suitable for Immer. System
metadata is separate from user fields.

The proposed storage change is `entry_id` as the primary key of every entry
row, with `(node_id, key, pos)` retained as a unique location constraint.
Moving or reordering an occurrence preserves its entry id; copying it creates
a new id. The spike uses `field_key` for the column named `key` in section 5.2.

**This is an experimental proposal, not an adopted schema or API change.**
The schema and contracts above have not been rewritten to assume it. If the
spike's approach is adopted, resolve the following and update the affected
sections together:

- **Entry identity and lifecycle (sections 3 and 5.1-5.2).** Define node identity
  versus field/list-occurrence identity, including repeated references and
  equal scalar values. Set id generation and immutability rules for scalar
  rows, list headers, and items; specify move, copy, delete/recreate, undo,
  and cross-draft behavior. Reconcile the primary key, unique location,
  column names, indexes, and value constraints with the complete field-type
  model, not just the spike's subset.
- **Lossless in-memory representation (sections 4-5 and 13).** Nail down typed
  field values, explicit references, system/user namespaces, list-item ids,
  and the boundary between editable content and read-only storage metadata.
  Preserve empty lists, all supported scalar types, original position keys,
  and the chosen text/blob representation. Decide whether entry ids are
  exposed through the public API or remain an internal editing detail.
- **Snapshot scope and consistency (sections 4, 8, and 13).** Define how a
  hydration identifies a consistent committed or working-state snapshot.
  Choose whole-project versus partial hydration, the lifetime of that state,
  and how refresh/reconnect works. Reconcile this with the existing
  on-demand agent reads and search model.
- **Edit-to-storage contract (sections 5, 10, and 13).** Specify typed editing
  helpers, supported direct edits, before/after comparison by stable ids,
  and the role of Immer patches. Do not equate array indices with row ids or
  assume one patch is one SQL statement. Define which unchanged rows and
  metadata must be preserved and how invalid identity edits are rejected.
- **Ordering and uniqueness (sections 5.1-5.2).** Set position-key generation,
  collision handling, length limits, and any rebalancing policy. Define
  persistence ordering for swaps and moves that would otherwise temporarily
  violate the unique location constraint, despite having a valid final state.
  Stable entry ids do not remove these problems.
- **Stale-state detection and branch routing (sections 4, 8, and 13).** Specify
  an atomic precondition/checking mechanism that detects both advanced Dolt
  HEADs and working-state changes without a new Dolt commit. Define branch
  selection for every connection, retry/reload behavior, and the relationship
  to turn ownership. Do not rely on a commit-hash comparison alone.
- **Transaction and turn boundaries (sections 8 and 13).** Define the atomic
  SQL persistence unit separately from the versioned turn commit, including
  validation, rollback, working-state durability, abandonment, and failure
  between transaction completion and the Dolt commit.
- **Merge and scoped bring-in semantics (sections 9 and 13-14).** Validate
  competing moves, move-versus-edit, deletion-versus-edit, and independently
  created fields with different entry ids at the same logical location.
  Specify application-level graph validation after row-level merging and
  how occurrence identity behaves across a scoped import. A clean row merge
  is not proof of a valid story graph; the spike's whole-branch merge tests
  do not replace the scoped bring-in contract.
- **Diagnostics and acceptance evidence (sections 12 and 15).** Distinguish
  deterministic JSON snapshots/text diffs, structural changes, and prose
  diffs. Require lossless round trips, stable-id moves/copies, repeated-value
  lists, rollback, stale-state rejection, and meaningful merge tests. Measure
  whole-project hydration and persistence against the existing performance
  goals before adopting that loading strategy.
- **Migration and historical compatibility (section 5.2).** Decide how
  existing entries acquire ids, how older revisions remain readable, and
  how branches with different schemas interact. Do not independently assign
  unrelated ids to corresponding existing rows on each branch. The spike
  can seed a fresh database; adopting the model requires an explicit migration
  policy rather than silently rewriting history.


## Contemplated Spikes

* DONE (spikes/dolt-story-tree): Represent tree in Dolt using local dev machine process
* CODING (spikes-hydrate-immer-persist): Hydrate, edit via javascript + immer, commit uses immer to map changes back to DOLT.
  * Passage restructuring after text edit
  * Updating annotations
* Text serialization of diffs in current working set
* Scripted scenario using javascript directly manipulating tree via immer (no service API at this point)
  * Do this on top of Hamlet
  * Check perf - speed and space
  * Check diff readability
* Implement service API and port scenario on top.
* Abstraction layer for Dolt and service so that we can run locally or in the cloud.
* Local agent loop with ability to call API
* Minimal local SPA author client experience
  * CodeMirror markdown source editing with decorators
  * Tree structure browser plus node create, delete, edit, move.
  * Conversation browser
  * Annotation browser
  * Inline annotation and fragment references <mark>Important to design</mark> 
* Cloud transition
  * [Azure hosting and customer authentication spike](../spikes/azure-hosting-auth/README.md):
    compare managed UI/API hosting and customer sign-in without requiring
    Microsoft accounts or a custom domain, prioritizing low administrator overhead.
  * Deployment and configuration
  * ngrok access to dev machine service
  * Authentication
  * Web site server
  * Web service
  * Decide app hosting technology. Container? Something else? Durable, performant storage. <mark>Investigate how to backup dolt by pushing to a repository</mark> 