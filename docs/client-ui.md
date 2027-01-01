# Client User Interface Elements and Design

## How to read this document

This describes where the client is going, not what to build now.

- **Build only what your task asks for,** but do not make the rest harder to add later.
- **Use these names exactly,** in code and in documents. Most come from VS Code. When you
  need a new one, look for VS Code's name first, and then for what other editors and
  copilots use. What authors see on screen may be different, and is not decided yet.
- **Highlighted text is an open question.** Ask about it. Do not answer it yourself, in
  code or here.
- [collaboration.md](collaboration.md) says how drafts, versions, saving, and agents work.
  Where the two differ, it is right.

Some words have one meaning here:

| Word | Meaning |
| --- | --- |
| **Author** | A person who uses the client. Not "user". |
| **Region** | One of the main parts of the window, such as the Status Bar or the Editor Area. |
| **View** | Something shown in a side bar, such as the Outline or Chat. |
| **Editor** | Something shown in a tab of the Editor Area: a Node Editor or a Text Editor. |
| **Label** | What a node is called on screen, from one of its fields: a scene's `title`, or a character's `name`. See [type-guides.md](type-guides.md#presentation-hints). |
| **Outline** | The project's tree. VS Code calls its tree of files Explorer, and uses "Outline" for what is inside one file. We use "Outline" for the whole project, in code and on screen, as the agents' `outline` tool does. |
| **Panel** | Not used. In VS Code, it is the region below the editors. |
| **Mode** | Not used, except in the name Zen Mode. Say "view" or "toggle". |

## General App Layout

The regions around the Editor Area have fixed places, and can be resized or hidden. Only the Editor Area can be split and rearranged, with a layout manager like Dockview.
Responsive layout strategies.
It would be nice to have a [Zen Mode](#zen-mode) that fills the screen with only the active editor.


## Regions, Views, and Editors

### Title Bar
Has indicators for the current author and current project. Has an Account menu for managing the current author (e.g. sign out).

### Status Bar
Has UI with draft info and save status and online vs offline status.

### Activity Bar
A fixed width bar of icons on the left, one for each view in the Primary Side Bar. Exactly one view is selected at any given time, and its icon uses a visual treatment to show this. The bar provides a means to show or hide the Primary Side Bar.

### Primary Side Bar
To the right of the Activity Bar. Shows the selected view, such as the Outline or Search. Can be collapsed.

### Outline View
Shows the project tree, as VS Code's Explorer shows files.

- Includes expand/collapse UI per node. Collapsing an interior node does not change the expand/collapse status of its descendent nodes. Expand/collapse states are persisted in browser local storage.
- Shows each node's label, or the start of its text if it has none.
- Selecting a node makes its editor active in the Editor Area. Making an editor active selects its node in the Outline.
- Includes UI (either buttons or gestures or both) for adding/removing/moving/copying/pasting/renaming nodes. Renaming a node means editing its label.
- Works on any project tree, with or without [type guides](type-guides.md). Authors can add folders and nodes of any kind, such as a `research` folder.
- Hides the project's type guides at first. Authors can choose to show them.
- Can display diffs relative to a baseline draft if [Show Diffs](#show-diffs) is on.
- Can display a marker for other authors' active nodes.
- **Much later:** editing a label in place. It is cut off with an ellipsis, and becomes a narrow one-line editor when the author starts to edit it. This suits short text such as titles. Until then, labels are edited in the Node Editor.

### Search View
Has a search box with options at the top and a list of search results at the bottom. Clicking on a result opens it in a [preview tab](#preview-tab), scrolls into position, and highlights the result.

### Export
Used to generate and download, say, Word or Postscript versions of the complete artifact.

### Annotations View
Has filtering UI at the top to filter by active editor and by annotation status. Lists annotations below. Selecting an annotation makes its editor active, scrolls into position and highlights. Annotation can be modified in the list. Current modifications are to `resolve` and `remove` annotations. We might allow annotation body editing later. The Annotations view probably also includes UI for creating a new annotation and for adding an annotation to the chat input as context.

### Fragments View
<mark>Is this a view of its own, or just part of the project tree?</mark>

### Editor Area
Holds one or more Editor Groups. Each has tabs at the top and its active editor below. Like with VS Code, a tab can be a [preview tab](#preview-tab) or kept open. Includes UI to rearrange, resize, split and close editors and Editor Groups. Needs to handle the case where no editor is open. <mark>Should it then show a Welcome page?</mark>

### Node Editor
Edits one node, not the nodes inside it. An act's editor shows the act's own fields, and lists its scenes as links.

- **Fields** are edited in place. The label comes first, in larger type.
- **Child nodes** are links, which behave exactly like items in the Outline. A type guide can ask for a list of nodes to be shown and edited in place instead. This suits small nodes such as beats, which are a sentence or two each.
- **Type guides** can suggest the order of fields, groups, what starts collapsed, and which texts open only in a Text Editor. All of that is [a hint](type-guides.md#presentation-hints), and a node without a guide works too.
- Without hints: the label, then short fields, then child nodes, and then any long text, which gets the space that is left. <mark>Is this a good default?</mark>

### Text Editor
Edits one text and nothing else, for immersive writing.

- In a Node Editor, clicking a text edits it in place. Clicking the field's name opens it in a Text Editor. This is the same for every text.
- A type guide can turn off editing in place for a field, for example a novel's chapter. Then the Node Editor shows the start of the text, and clicking that opens the Text Editor too.
- The client does not decide this by length. Otherwise a text would start to behave differently while someone writes it.

Both editors use the same component for text. So a text can be open in both at once, and everything here works in both:
- Can edit markdown or text. Uses CodeMirror decorators to make markdown editing look and feel closer to WYSIWYG.
- Can display live diffs relative to a baseline draft, if [Show Diffs](#show-diffs) is on.
- Can display other authors' cursors in color.
- Includes spell check.

### Secondary Side Bar
On the right. Shows the Chat view.

### Chat View
Analogous to Chat in VS Code. Has a scrollable sequence of turns. Below them is the chat input, for writing the current turn. This includes adding context, such as references to annotations, tree nodes, fragments, etc. Displays status while agent is running. Provides controls for stopping/steering agents. May provide UI for navigating back in time or setting the baseline to an earlier turn to see what changed.

## States

### Light/Dark Mode

### Zen Mode
Toggles whether the app window is entirely a single editor vs the normal layout.

### Font Size

### Current Author
<mark>Are authors part of a project or are they top level and projects are made available to authors?</mark>

### Current Project
Name/connection details for current project.

### Current Draft
Specifies which draft is currently being edited.

### Selected, Active, and Focused

| State | Applies to | Meaning |
| --- | --- | --- |
| **Selected** | A node in the Outline, or an item in another list | The highlighted one. Since the project could be empty, there must be some way to show that nothing is selected. |
| **Active** | An editor or an Editor Group | The one used last. It stays active while the author works in a view. |
| **Focused** | Anything | Receives the keyboard. Only one thing has the focus. |

So an editor can be active, and its node selected in the Outline, while the focus is in the search box.

### Preview Tab
A tab that is reused for the next node that is opened, and so does not stay. Its title is in italics. Editing it or double clicking its tab keeps it open. (A *pinned* tab is something else in VS Code: one that stays at the front.)

### Baseline vs Compare Draft
Used to drive diff engine. Baseline may be named in the Title Bar when it is set. It seems like we should be able to handle the case where the baseline has not been set. Either that or require it to be set, but allow it to be the same as the current draft.

### Show Diffs
A toggle that determines whether to show live diffs in editors and the Outline.

### Expanded vs Collapsed Project Node

## Persistence to Browser Local Storage

- <mark>Per browser tab? Per project? Per author?</mark>
- Possible items
  - Layout: the sizes of side bars and Editor Groups
  - The open editors in each Editor Group
  - Which tabs are preview tabs
  - Which nodes are expanded in the Outline
  - The selected node, the active editor, and what has the focus

## Special UI and Workflows

### Handling offline/not-connected

### Handling modal operations that should temporarily block editing

### Handling signed out or loss of authentication
This is more error reporting, although it may offer a link to sign in.

### Sign In

### Ability to move a view or editor into a floating window, display full screen, open another browser tab on the same project.

### Switch Projects
