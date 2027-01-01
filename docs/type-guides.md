# Type guides

**Status: draft principles. Nothing here is built.** It collects what we have decided, and
what we still need to. Highlighted text is an open question. Where this differs from section 6 of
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
3. **Agents look after guides.** Authors ask for changes in Chat. There is no editor for
   guides.
4. **Agents follow guides, and can check.** A tool reports where the project differs from
   its guides. It is advice: an agent may leave a difference alone, and the author decides.
5. **Changing a guide changes no content.** Whether to update older nodes to match is a
   separate choice.
6. **Everything works without a guide.** A node with no guide, or with fields that its guide
   does not mention, can be shown, edited, searched, moved, and merged like any other.
7. **Presentation is a hint.** The client has a sensible default for everything, and ignores
   hints that it does not know.

## Presentation hints

These are suggestions, to show what we mean:

| Hint | Example |
| --- | --- |
| Which field is the **label**: the one that names the node | `title` for a scene, `name` for a character |
| The order of the fields, and how they are grouped | Name and description first, notes last |
| Whether a field or group starts collapsed | Notes start collapsed |
| Whether a text is edited in place, or only in an editor of its own | A novel's chapter opens in its own |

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

## What has to change in the core

[project.ts](../core/project.ts) has one built-in schema for plays, and enforces it:

| An author or agent tries to | Today |
| --- | --- |
| Add a `research` folder to the project, or among the acts | Refused |
| Give a scene a `mood` | Refused |
| Add a scene without beats, or without text | Refused |
| Put notes in an act called "Research" | Accepted, but only as scenes |

Two things cause this:

- **The core needs a schema to walk the tree.** It does not have to. A text, a node, and a
  list of nodes can be told apart by their form, and the [merge](../core/merge.ts) already
  works that way.
- **A node does not say what type it is.** The core infers it from where the node is:
  whatever is in `scenes` is a scene. So a new kind of node has no type, and moving a node
  can change its type. **Proposal:** a node may name its guide, and does not have to.

The structural edits in stage 4 of [service.md](service.md#stages) depend on this, and so
does everything in the client that shows nodes. <mark>Do we do it before those?</mark>

## Open questions

- <mark>Where are guides kept? If they are part of the project's tree, then versions,
  merges, undo, and agents' edits all work on them already.</mark>
- <mark>How much of a guide is structured, and how much is prose? The label and the order of
  fields must be structured. Style can be prose.</mark>
- <mark>When an author adds a node by hand, what does it start with? Perhaps the fields that
  its guide or its siblings usually have.</mark>
- <mark>How do documents from outside come in: as text only, or with the original file kept
  too?</mark>
- <mark>Does an agent change a guide on its own, or propose it first?</mark>
