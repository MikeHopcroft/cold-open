# Client User Interface Elements and Design

## General App Layout

App uses a dock-able layout manager like DocView.
Responsive layout strategies.
It would be nice to have a full-screen focus mode that shows only the focused content editor.


## Panels and Regions

### Top Band
Has indicators for current user, current project. Has UI for managing the current user (e.g. log out).
<mark>Is there a better name for the `Top Band`? Maybe `Top Bar` or `Menubar`? What names do they use in VS Code?</mark>

### Bottom Band
Has UI with draft info and save status and online vs offline status.
<mark>Is there a better name for the `Bottom Band`? Maybe `Status Bar`? What names do they use in VS Code?</mark>

### Left Dock
A fixed width mode bar on the left, with an toggle-able expanded/collapsed container on the right for the selected Mode's content. Analogous to the left part of VS Code where modes include the file folders, search, changes, etc. Modes are mutually exclusive so exactly one mode is selected at any given time. The selected mode uses a visual treatment to show selection. The bar provides a means to toggle the mode content visibility.
<mark>What do they call this in VS Code?</mark>

### Project Tree Explorer Mode
A mode similar to the VS Code file explorer tree. Shows the project tree. Includes expand/collapse UI per node. Collapsing an interior node does not change the expand/collapse status of its descendent nodes. Expand/collapse states are persisted in browser local storage. Includes some provision for displaying a small amount of text in the tree - say to titles and truncated first sentences. These should be directly editable in the tree or the user can choose to edit them in the content pane. Includes UI (either buttons or gestures or both) for adding/removing/moving/copying/pasting/renaming nodes. Selecting a node activates it in the content area. Activating a content editor changes the selected node in the project. Works on a generic project tree, even in the absence of a type guide. Can display diffs relative to a baseline draft if diff mode is enabled. Can display a marker for other users' active nodes. <mark>Can the author add a new type of node to the tree, like a `research` folder to store research material? Can this be done in the tree or only in the type guide editor?</mark>

### Search Mode
Has a search well with options at the top and a list of search results at the bottom. Clicking on a result soft activates a content viewer, scrolls into position, and highlights result.

### Export Mode
Used to generate and download, say, Word or Postscript versions of the complete artifact.

### Annotations List
Has filtering UI at the top to filter by active content tab and by annotation status. Lists annotations below. Selecting an annotation activates content viewer, scrolls into position and highlights. Annotation can be modified in the list. Current modifications are to `resolve` and `remove` annotations. We might allow annotation body editing later. The annotation list panel probably also include UI for creating a new annotation and for inserting a reference to an annotation into the prompt panel.

### Fragment List
Is this a special panel or just a region in the project tree.

### Content Panes
A tabbed container of Content Editors. Tabs are at the top. Selected content editor is below. Like with VS Code, has the notion of soft/hard opened tabs. Includes UI rearrange, resize, split and close Content Editors. Needs to handle the case where no Content Editor is open. Maybe should a "getting started" message?

### Content Editor
Analogous to VS Code content editor. Edits an entire subtree rooted at the selected node in the Project Explorer. The editor has some conventions/heuristics, such as
- If the node has a `title` property, a fixed-height editable region for the title will appear at the top.
- Properties other than `title` and `text` are stacked below, possibly in a region that can toggle between hidden and revealed.
- If the node has a `text` property, it consumes all available vertical space below.
- Can edit markdown or text. Uses CodeMirror decorators to make markdown editing look and feel closer to WYSIWYG.
- Can display live diffs relative to a baseline draft, if diff mode is enabled.
- Can display colored insertion point markers for other users.
- Includes spell check.

### Author-Agent Transcript
Analogous to the VS Code Chat pane. Has a scrollable sequence of turn cards. Provides editing for the current turn. This includes inserting references to annotations, tree nodes, fragments, etc. Displays status while agent is running. Provides controls for cancelling/steering agents. May provide UI for navigating back in time or setting the baseline to an earlier turn to see what changed.

## States

### Fullscreen Focus Mode
Toggles whether the app window is entirely a single content editor vs DocView layout.

### Font Size

### Current User
Are users part of a project or are they top level and projects are made available to users?

### Current Project
Name/connection details for current project.

### Current Draft
Specified which draft is currently being edited.

### Focused
Indicates that a panel is focused for input. Two flavors: selected and focused. So a content editor could be associated with the selected project node, but doesn't have keyboard. An example would be where the IP is in the search well.

### Selected
Node in project explorer that is currently selected. Since the project explorer could be empty there must be some way to show that nothing is selected.

### Hard vs Soft Opened Tab
Like the VS Code behavior (what is this called), where tabs don't stick open until they have been edited or double clicked.

### Baseline vs Compare Draft
Used to drive diff engine. Baseline may be named in the top bar when it is set. It seems like we should be able to handle the case where the baseline has not been set. Either that or require it to be set, but allow it to be the same as the current draft.

### Diff Mode Toggle
Determines whether to show live diffs in content editors and the project tree.

### Expanded vs Collapsed Project Node

## Persistence to Browser Local Storage

- Per browser tab? Per project? Per user?
- Possible items
  - Panel layout and splitter settings
  - Tabbed container contents
  - Soft/hard open status for tabbed container status
  - Project explorer node expand/collapse settings
  - Selected project node. Active and focused tab.

## Special UI and Workflows

### Handling offline/not-connected

### Handling modal operations that should temporarily block editing

### Handling logged out or loss of authentication
This is more error reporting, although it may offer a link to login.

### Login

### Ability to pop out a panel, display full screen, open another browser tab on the same project.

### Switch Projects
