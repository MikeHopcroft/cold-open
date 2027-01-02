# Notes on client-ui.md (temporary)

Comments on [client-ui.md](client-ui.md), worked through in waves. Delete this file when
every wave is done.

## Progress

- [x] **Wave 1: names and preamble.** VS Code's names are used throughout, and the preamble
  is in. Left for later waves: what authors see on screen, and anything that changes the
  design.
- [x] **Wave 2: what opens, and where.**
  - [x] An editor opens one node. Its children are links that behave like items in the
    Outline (Clarity 1). A type guide can ask for a list to be edited in place, such as beats.
  - [x] Two kinds of editor: the Node Editor, and a Text Editor for one text. Clicking a text
    edits it in place, and clicking its name opens the Text Editor.
  - [x] Type guides suggest how to show fields, including which one is the label
    (Clarity 2). Started [type-guides.md](type-guides.md).
  - [x] Renaming means editing the label. Editing it in the Outline comes much later
    (Clarity 5).
  - [x] Explorer is called the Outline, in code and on screen.
  - [x] The outer layout is fixed, with docking only in the Editor Area (Clarity 3).
- [x] **Loosen the core,** before wave 3, in case it changes our minds. The
  [design](type-guides.md#how-the-core-works) is agreed, and the core now
  accepts any structure. Keeping guides in the project comes later, with the agent.
- [x] **Wave 3: foundations.** In client-ui.md: [State](client-ui.md#state),
  [Links](client-ui.md#links), [Commands](client-ui.md#commands),
  [Messages and errors](client-ui.md#messages-and-errors),
  [Color themes](client-ui.md#color-themes), and [Accessibility](client-ui.md#accessibility).
  Back and Forward are to be tried in use.
- [ ] **Wave 4: other people and agents.** What a diff compares (Clarity 4), shared chat,
  steering, reviewing and undoing agent work, history, and being offline or signed out.
- [ ] **Wave 5: the remaining features.** What is missing, fragments, export, the open
  questions in [type-guides.md](type-guides.md), and labels on screen.
- [ ] **Wave 6: finish.** Reorganize the document, absorb
  [author-client.md](author-client.md). The plan has its own document,
  [client-plan.md](client-plan.md).

The comments below are as first written. Later decisions are in the list above.

# The comments

The document is a good base, and your VS Code instinct works: almost everything in it already has a VS Code name. The main gaps are what an editor opens, who sees what when several people share a draft, and which state lives where. I haven't edited it; these are comments.

## Clarity
These are the points I'd settle first, because changing them later would mean rework:

1. **What does a Content Editor open?** You say "an entire subtree", but describe only one node's title, text and properties. If I open Act I, do I see its scenes? I'd open one node at a time, and add a continuous reading view later.
2. **Title and text don't cover every node.** A character has a `name` and a `description`, and a scene holds a list of beats. The editor should follow the schema, not two fixed names.
3. **What can be docked?** I'd fix the outer layout and allow splits and tabs only in the middle, as `author-client.md` already says. That also limits how much depends on Dockview.
4. **A baseline is a version, not a draft.** Diffs compare the live draft with an earlier version, such as the one before the agent's turn.
5. **"Renaming" means editing the title,** because authors never see slugs. Truncated first sentences shouldn't be editable in the tree, since you'd be editing text you can't fully see.

## Naming
| You wrote | VS Code calls it |
| --- | --- |
| Top Band | **Title Bar** |
| Bottom Band | **Status Bar** |
| Left Dock | **Activity Bar** (icons) plus **Primary Side Bar** (contents) |
| Explorer, Search "modes" | **Views** |
| Content Panes | **Editor Area**, made of **Editor Groups** |
| Content Editor | **Editor** |
| Author-Agent Transcript | **Chat** view, in the **Secondary Side Bar** |
| Soft / hard tab | **Preview** tab / kept open ("pinned" means something else) |
| Fullscreen Focus Mode | **Zen Mode** |
| Selected / soft activates / focused | **Selected**, **active**, **focused** |

- **Avoid "mode" and "panel" as general words.** You use "mode" for three different things, and VS Code's Panel is the area below the editor.
- **Keep two names where needed.** Your authors have never seen VS Code, so "Explorer" and "diff baseline" won't help them. Use VS Code's names in code and documents, and plain labels on screen: "Outline", "Show changes since…", "Focus".
- **Use "author", not "user",** to match our other documents.

## Completeness
**Missing, and likely to affect the architecture**
- **Commands:** give every action one named command, so buttons, menus, shortcuts and a later Command Palette share it.
- **Shared chat:** several authors share one draft. Do they see each other's unsent prompts? Can two agents run at once?
- **Addresses:** put the project, draft and node in the URL. Links and second browser tabs then work almost for free.
- **Accessibility:** keyboard use and screen readers.

**Missing features:** version history (VS Code's **Timeline**), reviewing and undoing agent work, conflicts, recently deleted items, creating and switching drafts, who else is here, sharing, type guides, import, find and replace, word count, settings, and notifications.

**Conflicts with the current design**
- **Steering an agent:** today we support only Stop, and nothing is added to an agent's conversation while it works.
- **Adding a `research` folder:** the built-in schema doesn't allow it. That needs type guides.
- **Being logged out** is more than an error message: unsaved words may exist only in that tab.

**Your open questions:** people are top-level, and are members of projects. Export fits better as a command than as an Activity Bar view. Fragments were meant as alternative passages an agent offers, but we've never defined them, so I'd mark them undecided.

## Organization
1. How to read this document
2. Names: a table of code name, on-screen label and meaning
3. Layout
4. Views and editors
5. **State: who owns it and where it lives.** This would replace "States" and "Persistence", and matters most for avoiding rework:

| Where | Examples |
| --- | --- |
| Server, shared | Text, tree, notes, chat |
| Live, not stored | Cursors, who is where |
| URL | Project, draft, active node |
| Browser storage, per person and project | Layout, open tabs, expanded nodes |
| Memory | Focus, menus |

6. Workflows: offline, logged out, deleted while open, agent finishes
7. Open questions, collected from the highlights

It should also absorb `author-client.md`, which still mentions LightningFS, so we don't have two client documents.

## Preamble
Yes, and short. Without one, an agent may build everything it reads, or quietly answer your highlighted questions. Something like:

> This describes where the client is going, not what to build now. Build only what your task asks for, but don't make the rest harder. Use these names exactly in code and documents. Highlighted text is an open question: ask, don't decide. For how drafts, versions and agents work, `collaboration.md` is right where the two differ.

## Before I revise it
1. Does an editor open one node, or a whole subtree?
2. Is the outer layout fixed, with docking only in the Editor Area?
3. Do you want separate on-screen labels for authors?

If you agree with my suggestions on all three, I can restructure the document that way. Then we can discuss the plan, which I'd keep in its own document because it will change much faster than this one.
