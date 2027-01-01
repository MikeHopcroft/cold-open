# Type guides

**Status: draft principles, and an agreed design for the core.** Steps 1 and 2 of
[the design](#in-what-order) are built: the core accepts any structure. Guides in the
project are not. Highlighted text is an open question. Where this differs from section 6 of
[design.md](design.md#6-type-guides), this is right.

## What a type guide is

A type guide describes one kind of node in a project, such as a scene or a character: what
it is for, which fields it usually has, how they should read, and how to show them. It is
mostly a style guide for agents, and partly a set of hints for the client.

**It is not a schema.** Nothing is refused because it does not match a guide.

## Principles

1. **The project comes first.** Guides describe what authors do, and change as the project
   does. An unfinished or unusual project is a normal one.
2. **Casual structure is easy.** "Add a `research` folder and copy in these documents" works
   at once, with no guide for any of it.
3. **Agents look after guides.** Authors can open and edit a guide like any other node, but
   we encourage them to ask in Chat instead, so that the agent can bring the tree into line.
   There is no special editor for guides, and the Outline hides them at first, as VS Code
   hides the `.git` folder.
4. **Guides say what is expected.** For example: "A beat is one to three sentences. It says
   what changes, for whom, and why it matters." This is their most important use. An agent
   reads the guide before it writes that kind of node.
5. **Agents follow guides, and can check.** A tool reports where the project differs from
   its guides. It is advice: an agent may leave a difference alone, and the author decides.
6. **Changing a guide does not require changing the tree,** but an agent normally brings the
   tree into line in the same turn.
7. **Nothing that someone wrote is lost that way.** If a guide drops a concept, its content
   stays or moves, and the agent says where. Agents delete content only when an author asks
   for that.
8. **Everything works without a guide.** A node with no guide, or with fields that its guide
   does not mention, can be shown, edited, searched, moved, and merged like any other.
9. **Presentation is a hint.** The client has a sensible default for everything, and ignores
   hints that it does not know.

## An example

Any design has to make this easy:

| | The author | The agent |
| --- | --- | --- |
| Day 1 | Starts a play. It has only a title. | |
| | "Today I'd like to focus on story beats", and says what a beat is. | Adds a guide for beats |
| | Brainstorms. Both add and edit beats. | Adds a list of beats to the play |
| | Wants to discuss which beats matter most. | Adds `priority` to the guide, and to the beats |
| Day 2 | Introduces scenes, and asks for a first attempt at grouping the beats. | Adds a guide for scenes, adds scenes to the play, and moves the beats into them |

On day 2, someone may be editing a beat while the agent groups them. The beat must end up in
its scene, with their edit.

## Presentation hints

These are suggestions, to show what we mean:

| Hint | Example |
| --- | --- |
| Which field is the **label**: the one that names the node | `title` for a scene, `name` for a character |
| The order of the fields, and how they are grouped | Name and description first, notes last |
| Whether a field or group starts collapsed | Notes start collapsed |
| Whether a text can be edited in place, or only in an editor of its own | A novel's chapter opens in its own |
| Whether a list of nodes is shown as links, or edited in place | A scene's beats, in place |

- **The label is the most useful.** The Outline, tabs, the top of the Node Editor, search
  results, and the agent's `outline` tool all need to know what to call a node. Today the
  core looks for `title` and then `name`.
- Hints belong to the project, so everyone sees them. What one person has expanded or
  resized is theirs, and stays in their browser.
- A guide can change while people are typing, for example when an agent's work lands. The
  text that someone is writing in must not move or close.

## What is always enforced

Some rules protect the data, and have nothing to do with guides:

- Each node has its own `$id`, and siblings have different slugs.
- Each text has one ID, and belongs to one field.
- Text is [valid](architecture.md#characters).
- Annotations have a fixed form, because the system depends on it.

## How the core works

The core used to have one schema for plays, and enforced it. It refused a `research` folder,
a `mood` on a scene, and even the first step of the example above: a play with only a title.
Now it accepts any structure. The guides for plays are in [guides.ts](../core/guides.ts)
until projects hold their own.

**1. A field's form says what it is:**

| Form | Is |
| --- | --- |
| Words | A text, which several people can edit live |
| A number, or yes or no | A value |
| A list of nodes | Child nodes, in order |
| One node | A child node that is always there, such as the script |

Every other form is refused, such as a list of words. That is easy to allow later, and hard
to take back. Edits cannot add a single node, or remove one.

**2. A node may say what type it is,** in `$type`, for example `"$type": "scene"`. It is the
name of a guide, and it is fine if there is none. A scene stays a scene wherever it is
moved. A list can hold nodes of different types.

`$type` holds the guide's slug, so `scene` will mean `guides/scene`. Authors never see slugs,
so a guide's title can change on screen without changing any nodes. A new node gets the type
of the list it goes in, unless it says otherwise. The root of a play is a `play`, because
`project` is not allowed as a slug.

We chose the slug rather than the guide's ID because it can be read, and works before there
is a guide. The cost is that changing a guide's slug has to change its nodes. We will see in
use whether that happens often.

**3. Lists keep their names.** Children stay in named fields, such as `acts` or `beats`, and
a plain folder uses `children`. So addresses stay as they are, and a node can have several
lists. We decided against one unnamed list for each node, as folders have. That is simpler,
but every address would change, and characters and acts would be mixed together.

**4. New fields are added on purpose.** The edits `addField`, `removeField`, and
`renameField` change which fields a node has. Every other edit refuses a field that does not
exist, and suggests the nearest name, so that a typing mistake cannot create a second list
called `scene`.

- Renaming keeps the text and its notes.
- A list must be empty before it is removed, so that no node is lost by accident.
- A new node can have any fields. If they differ from its guide, the result says so.
- `setType` changes a node's type, and nothing else.

**5. Nodes can be added and moved anywhere,** except among annotations.

**6. Guides decide the order of fields,** for the client and for agents. Fields that a guide
does not mention follow, by name.

**7. The merge handles new fields and lists.** It used to lose a list that one side
added, with everything in it, and report nothing. Now:

- If one side removes a list and the other adds to it, the list stays, with only what was
  added, and that is reported.
- If both use the same field for different things, such as a text and a list, the draft's
  stays and the other is reported.
- A text whose field is renamed keeps any edits that the other side made to it.

**8. Guides will be ordinary nodes in the project,** in a list called `guides`. Versions, merges,
undo, and agents' edits then all work on them already. A guide has a text that says what is
expected, and a list of its fields. Each field has a description, and hints as yes or no.

### In what order

1. **Merge** (done). Its random tests now also add, remove, and rename fields and lists of any
   kind.
2. **Structure** (done). Types on nodes, reading by form, and the new edits. *Earnest* has a
   `$type` on each node, and the file format is now `cold-open/3`. The agent passes all 40
   regression cards. We also tried the example above by hand with the real model, and it
   worked the first time, with every beat kept.
3. **Guides in the project,** with the tool that checks, and new instructions for the agent.
   The example above becomes an evaluation with a real model.

Stage 4 of [service.md](service.md#stages) and the client need the first two. The third can
come with the agent, in step 6 of the [next steps](collaboration.md#next-steps).

## Open questions

- <mark>How does an author see what an agent took away? A turn's summary could say how many
  words it removed, and from where.</mark>
- <mark>When an author adds a node by hand, what does it start with? Perhaps the fields that
  its guide or its siblings usually have.</mark>
- <mark>How do documents from outside come in: as text only, or with the original file kept
  too?</mark>
- <mark>Does an agent change a guide on its own, or propose it first?</mark>
