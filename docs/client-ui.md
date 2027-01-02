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
| **Command** | Something an author can do, such as deleting a node. See [Commands](#commands). |
| **Link** | A URL that opens a draft, and something in it. In code, its pattern is a *route*, such as `/drafts/:draft`. Not "address", which is where something is in a project, such as `script/acts/act-i`. |
| **Tab** | A tab in the Editor Area. Say "browser tab" for the browser's. |
| **Label** | What a node is called on screen, from one of its fields: a scene's `title`, or a character's `name`. See [type-guides.md](type-guides.md#presentation-hints). |
| **Outline** | The project's tree. VS Code calls its tree of files Explorer, and uses "Outline" for what is inside one file. We use "Outline" for the whole project, in code and on screen, as the agents' `outline` tool does. |
| **Panel** | Not used. In VS Code, it is the region below the editors. |
| **Mode** | Not used, except in the name Zen Mode. Say "view" or "toggle". |

## General App Layout

The regions around the Editor Area have fixed places, and can be resized or hidden. Only the Editor Area can be split and rearranged, with a layout manager like Dockview.
For narrow windows, see [Small screens](#small-screens).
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

- Includes expand/collapse UI per node. Collapsing an interior node does not change the expand/collapse status of its descendent nodes.
- Shows each node's label, or the start of its text if it has none.
- Opening a node, by clicking it or with Enter, makes its editor active in the Editor Area. Making an editor active selects its node in the Outline, and expands what it is in. [Arrow keys](#keyboard-in-the-outline) move through the Outline without opening anything.
- Includes UI (either buttons or gestures or both) for adding/removing/moving/copying/pasting/renaming nodes. Renaming a node means editing its label.
- Works on any project tree, with or without [type guides](type-guides.md). Authors can add folders and nodes of any kind, such as a `research` folder.
- Hides the project's type guides at first. Authors can choose to show them.
- Can display diffs relative to a baseline draft if [Show Diffs](#show-diffs) is on.
- Shows a colored dot beside each node that [another author](#other-authors) has active.
- **Much later:** editing a label in place. It is cut off with an ellipsis, and becomes a narrow one-line editor when the author starts to edit it. This suits short text such as titles. Until then, labels are edited in the Node Editor.

### Search View
Has a search box with options at the top and a list of search results at the bottom. Clicking on a result opens it in a [preview tab](#preview-tab), scrolls into position, and highlights the result.

Search has these options, and so does Find. [How search works](#how-search-works) covers the
rest.

| Option | At first | Notes |
| --- | --- | --- |
| **Match Case** | Off, as in VS Code | For agents it is on, because they quote exactly |
| **Match Whole Word** | Off | |
| **Search in** | The whole project | Or one node and everything in it, such as Act I |
| **Types and fields** | All | Later. For example, only the titles of scenes. |
| **Regular expressions** | Not offered | VS Code has them. Our authors are unlikely to want them. |

- Type guides are searched only while the Outline shows them.
- Annotations are included, as a group of their own.
- Replacing in many texts at once comes later. It needs a preview, and its own Undo.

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

**Every text on the screen is a live editor.** There is no plain version that turns into one when
it is clicked, so nothing can shift at that moment. We tried all 223 texts of *Earnest* on one
page: they opened in 60 ms, and typing and scrolling stayed smooth.

Both editors use the same component for text. So a text can be open in both at once, and everything here works in both:
- Can edit markdown or text. Uses CodeMirror decorators to make markdown editing look and feel closer to WYSIWYG.
- Can display live diffs relative to a baseline draft, if [Show Diffs](#show-diffs) is on.
- Shows [other authors'](#other-authors) cursors and selections in color, with their names.
- Includes spell check.

### Other Authors
Each author has one color, which is the same for everyone in the project and everywhere it appears.

| Where | What shows | The name |
| --- | --- | --- |
| In a text | A cursor in their color, where they would type, and a tint behind what they have selected | Above the cursor, when pointing at it |
| In the Outline | A dot beside the node they have active. If that node is inside a collapsed one, the dot is on the collapsed one. | When pointing at the dot |
| In the Title Bar | Everyone who is here | Always there, so nobody needs to find a cursor to know whose it is |

- Cursors move at once, and never push the text aside.
- They go away when the author leaves or loses the connection.
- An author's own cursor looks as it always does.
- Agents have no cursor, because they work in a copy of their own. Chat shows what they are doing.
- Later: click a name to go to where that author is.

### Secondary Side Bar
On the right. Shows the Chat view.

### Chat View
Analogous to Chat in VS Code. Has a scrollable sequence of turns. Below them is the chat input, for writing the current turn. This includes adding context, such as references to annotations, tree nodes, fragments, etc. Displays status while agent is running. Provides controls for stopping/steering agents. May provide UI for navigating back in time or setting the baseline to an earlier turn to see what changed.

**The unsent message is shared.** Everyone in the draft sees it as it is written, with each
other's cursors, and can change it. So authors can discuss a request and write it together.
Anyone can send it. There is one for each draft, and it is saved like any other text. See
[Conversations](collaboration.md#the-unsent-message).

## State

Each piece of state has one owner. Everything else reads it from there, and never keeps a
copy that could differ.

| Owner | Holds | Lasts |
| --- | --- | --- |
| **The server** | The project: text, tree, annotations, versions, and Chat, with its unsent message. People, and who is a member of what. | Permanently |
| **The live connection** | Who else is here, which node they have open, and their cursors | While they are connected |
| **The link** | The draft, and the node or text in the active editor | As long as someone keeps it |
| **The browser's storage** | This author's [layout and settings](#what-the-browser-remembers) | Until the browser's data is cleared |
| **The open page** | The focus, menus, cursors and scroll positions, undo history, and edits that are not saved yet | Until the page closes or reloads |

### Which state is where

| State | Owner | Notes |
| --- | --- | --- |
| Current author | Server | From the sign-in. People are not part of a project. They are [members](service.md#people-and-access) of it, and can be in several. |
| Current draft | Link | It also says which project this is, because a draft belongs to one. |
| Active editor | Link and layout | The link has only the active one. The layout has the rest. |
| Open editors, [preview tabs](#preview-tab), Editor Groups, sizes | Browser's storage | |
| Selected view, hidden side bars, expanded nodes | Browser's storage | |
| [Show Diffs](#show-diffs) and the [baseline](#baseline-vs-compare-draft) | Browser's storage | For this author only. Others do not see it change. |
| [Color theme](#color-themes), and text size | Browser's storage | |
| [Zen Mode](#zen-mode) | Open page | Reloading leaves it, so nobody is stuck in it. |
| Save status, online or offline | Live connection | Calculated, never stored |

### In the code

- **`DraftConnection`** ([connection.ts](../live/connection.ts)) holds the shared state of one
  draft. A page has one for the open draft. When the author switches, the page keeps the old
  one until all of its edits are saved.
- **The workbench** (VS Code's name) holds this author's layout: what is open, active,
  selected, and expanded. It is plain TypeScript, without React or the DOM, so that tests
  run without a browser.
- **React components** show that state and run [commands](#commands). They keep only what
  nobody else needs, such as whether a menu is open. They read shared state with React's
  `useSyncExternalStore`, which `DraftConnection` is ready for. We do not need a state
  library.
- **The Editor Area sits behind a small interface:** open, close, activate, save, and
  restore. The first version can be a row of tabs. If we then use DockView, it owns the
  arrangement of tabs and groups, and nothing outside knows that it is there.
- **An editor holds no state that matters.** Closing or moving one loses nothing. The
  [DockView spike](https://github.com/MikeHopcroft/cold-open/pull/4) came to the same
  conclusion.

**Undo history belongs to a text, not to an editor.** There is one for each text, kept until
the author leaves the draft. So an author can close an editor, open it again, and still undo. Two
editors on one text share it. Ctrl+Z never changes a text that is out of view.

### What the browser remembers

- **For each author and project,** on this browser: the layout. It is for the project and not
  the draft, as VS Code remembers a folder's layout whichever branch is open. Drafts share
  node IDs, so the same scenes stay open when an author switches. Anything that the draft does
  not have is left out.
- **For each author,** on this browser: the color theme, and text size.
- **Each browser tab has its own layout,** in `sessionStorage`, which survives a reload. A new
  one starts with the layout that was changed last, from `localStorage`.
- **Never the project's words,** because other people may use the computer. Store only IDs.
- It can be missing, old, or broken at any time. Then the client starts with the default
  layout, and says nothing. Each item has a version number.

### Selected, Active, and Focused

| State | Applies to | Meaning |
| --- | --- | --- |
| **Selected** | A node in the Outline, or an item in another list | The highlighted one. Since the project could be empty, there must be some way to show that nothing is selected. Later, there may be several, to move or delete together. |
| **Active** | An editor or an Editor Group | The one used last. It stays active while the author works in a view. |
| **Focused** | Anything | Receives the keyboard. Only one thing has the focus. |

So an editor can be active, and its node selected in the Outline, while the focus is in the search box.

Commands change these together. For example, opening a node selects it and makes its editor
active, in one step. Never make one state follow another by watching it, because two that
watch each other can loop.

### Preview Tab
A tab that is reused for the next node that is opened, and so does not stay. Its title is in italics. Editing it or double clicking its tab keeps it open. (A *pinned* tab is something else in VS Code: one that stays at the front.)

### Zen Mode
Toggles whether the app window is entirely a single editor vs the normal layout.

### Baseline vs Compare Draft
Used to drive diff engine. Baseline may be named in the Title Bar when it is set. It seems like we should be able to handle the case where the baseline has not been set. Either that or require it to be set, but allow it to be the same as the current draft.

### Show Diffs
A toggle that determines whether to show live diffs in editors and the Outline.

## Links

A link opens a draft, and something in it:

| Link | Opens |
| --- | --- |
| `/` | The author's projects |
| `/projects/<project ID>` | The project's main draft. The address bar then shows the draft's own link. |
| `/drafts/<draft ID>` | A draft, with the layout that this browser remembers |
| `/drafts/<draft ID>?node=<$id>` | That node, in a Node Editor |
| `/drafts/<draft ID>?text=<text ID>` | That text, in a Text Editor |

- **A link to a node or text always includes the draft,** because drafts of a project share
  node IDs. Scene 3 exists in each, with different words.
- **Links use IDs,** so they still work after a node is moved, renamed, or edited. They hold
  none of the project's words, because links end up in logs and other people's messages.
- If the draft does not have the node, say so, and open the draft without it. If the author
  cannot see the draft, say the same as if it did not exist.
- Later, links can also open an annotation, or compare with a version.
- **In Chat,** agents name nodes by address, which changes when a node moves. So the service
  turns each one into a link when it saves the message.

The server has to answer with the page for `/drafts/…`. It does not yet.

### The address bar, Back, and Forward

The address bar always shows the link of the active editor, so an author can copy it, reload,
or open a second browser tab. Back and Forward work as Go Back does in VS Code. <mark>We will
see how this feels in use.</mark>

| The author | The address bar shows | Back goes to |
| --- | --- | --- |
| Opens *Earnest* from the list of projects | The draft, and the editor that was active last time | The list of projects |
| Opens Scene 3 | Scene 3 | The editor before it |
| Clicks the tab of Scene 1, or another Editor Group | Scene 1 | Scene 3 |
| Searches, scrolls, types, or expands nodes | No change | |
| Closes Scene 1, so that Scene 3 is active | Scene 3 | Scene 1, which opens again |
| Closes the last editor | The draft alone | The editor that was closed |
| Switches to another draft | That draft, and the same scene if it has it | The first draft, and the scene that was open there |

- **Switching drafts does not reload the page,** or wait. Each entry in the history says which
  draft it belongs to, so Back can return to an earlier one.
- **Opening a draft makes one entry, not two.** When the client fills in which editor was active
  last time, it replaces the entry. Otherwise Back would seem to do nothing.
- If Back reaches something that was deleted, say so and stay where the author is.
- The title of the browser tab is the node's label and the project's name. The browser keeps
  titles in its history on this computer.

## How Search Works

There are several kinds of search. They come in this order:

| | Kind | Where it runs |
| --- | --- | --- |
| 1 | **Find** (Ctrl+F): in the active editor, including every field that it shows | Browser |
| 1 | **Search** (Ctrl+Shift+F): in the whole draft, with its annotations | Browser |
| 1 | **Filter** in the Outline: by label | Browser |
| 2 | In another version: open the version, and then Find or Search in it | Browser, which gets the whole version first |
| 3 | In all past versions: "I wrote a line about a lighthouse, and cut it" | Server |
| 3 | In Chat: "I'm sure that we discussed this" | Server |
| Later | By meaning: "where does Jack lie?" | Ask an agent, who can already search and read |

**There is no index.** The browser already holds the whole draft, so it reads through all of it.
That works offline, and cannot be out of date. It happens in two parts:

1. **Prepare each text once.** [textmatch.ts](../core/textmatch.ts) makes a simplified copy, for
   example in lower case and with straight quotes, and remembers which characters each part came
   from. It makes a new one only when that text changes.
2. **Search the copies** for the prepared query, with a plain text search and no regular
   expressions. The remembered positions say what to highlight in the original.

For all of *Earnest*, the first part takes about 25 ms, and the second under 1 ms. Today the code
does both every time. Keeping the copies is all that has to change.

**Results change with every key,** and as others type. The list shows the first results in each
text, and a count, so that searching for "e" does not draw thousands of rows.

**What counts as a match:**

| | Rule |
| --- | --- |
| Upper and lower case | The same for authors, unless Match Case is on. Different for agents. |
| Accents | A plain letter finds any accent, so `cafe` finds `café`. An accented one finds only itself. This is not built: today `cafe` does not find `café`. |
| Quotes, spaces, line breaks | Straight and curly quotes are the same. So is any space or line break. |
| How a letter is stored | Never matters. See [characters](architecture.md#characters). |
| Word forms | `muffin` finds `muffins`, because part of a word is enough. `run` does not find `ran`. |
| Typing mistakes | Not corrected |

We do not reduce words to their stems, as web search does. It works differently in each
language, and finds words that the author did not type. Writers usually look for words that
they remember. All of these rules are in one file, so they are easy to change.

**Past versions and Chat** are only on the server, so Postgres searches them. Each distinct text
is stored once, which keeps this small. In a test, 4,000 old texts, 80 MB in all, took 0.2
seconds without an index. That is about a thousand hours of writing. Postgres has an index for
parts of words (`pg_trgm`) for when that is not enough. This finds only words that reached a
version. Words typed and deleted within a few minutes are kept, but cannot be searched.

## Commands

Everything that an author can do is a command with a name, as in VS Code. Buttons, menus,
keyboard shortcuts, and later a Command Palette all run the same one.

| A command has | For example |
| --- | --- |
| An ID | `outline.deleteNode` |
| A title, for menus and screen readers | Delete Scene |
| A test for whether it can run now | The draft is online, and a node is selected |
| A shortcut, perhaps | Delete, when the Outline has the focus |
| What it does, with everything it needs passed in | Delete *this* node, not "whichever is selected" |

- **If a command cannot run, its button is disabled and says why,** such as "You are offline".
- **A command can fail.** The server may refuse an edit, because someone else just changed the
  same thing. A [notification](#messages-and-errors) says why.
- **Dragging is a shortcut for a command.** Anything that can be dragged can also be done
  without dragging: Move Up, Move Down, and Move To.
- Typing is not a command.

### Shortcuts

- Some keys belong to the browser, and a page cannot have them: Ctrl+W, Ctrl+T, and Ctrl+N
  (Cmd on a Mac). So closing a tab needs another shortcut. In some browsers
  Ctrl+Shift+P is also taken, so the Command Palette should open with F1 too, as in VS Code.
- **[Find](#how-search-works) (Ctrl+F) has to be ours.** The editor puts only the lines in view on the page. In a
  test with 2,000 lines, the browser's own Find did not see the rest.
- **Ctrl+S** shows that everything is saved, rather than offering to save the page.
- Ignore shortcuts while someone is composing a character, as in Chinese or Japanese.

### Undo

There are two kinds, and the line between them is never blurred:

- **Ctrl+Z undoes typing,** in the text that has the focus. It does nothing anywhere else.
- **Moving, deleting, and other changes to the structure** have an **Undo** button, in a
  notification such as "Deleted *Act I, Scene 3*. Undo". A deleted node also stays in the
  "Recently deleted" list, so nothing depends on being quick.

One Ctrl+Z for both would have to choose between the last words and the last move, and could
change something that is out of view. Undoing an agent's turn is a third thing, in Chat.

## Messages and Errors

Where a message appears depends on what it is about. The names are VS Code's.

| What happened | Where | Goes away |
| --- | --- | --- |
| Something is true for a while: offline, or not saving yet | **Status Bar** | When it stops being true |
| Writing is at risk: signed out, or the server refused an edit | **Banner** across the top of the page, with what to do | When it is solved |
| A command failed or can be undone: "Ben just moved this scene" | **Notification** in the lower right | Failures stay until they are closed. The rest fade after about 10 seconds, but not while the author points at them or they have the focus. |
| It is about one thing: this scene was deleted, or this agent's turn failed | **In place,** in that editor or turn | With the thing itself |
| The author must decide before something is lost: "Ben is typing here. Delete it anyway?" | **Dialog** | When they answer |

- **A dialog appears only as an answer to something the author just did.** It blocks everything
  else and takes the focus, so one that came by itself would swallow what someone is typing.
  Errors are never dialogs.
- **Say what happened, whether their writing is safe, and what to do next,** in that order and
  in plain words. Details for us go to the log, without anyone's words.
- **Do not say the same thing twice.** While offline, one line in the Status Bar is enough, not
  a notification for each command.
- **If part of the client breaks,** only that part shows "Something went wrong here. Try
  again". The rest goes on working, and edits are still saved.

## Color Themes

The client has a light theme and a dark one. Everything has to work in both from the day it is
added, because finding every missed color later is slow.

- **The choices are Light, Dark, and Same as Computer,** which is the default and follows the
  computer as it changes.
- **Every color has a name that says what it is for,** such as `--editor-background` or
  `--diff-added`. They are CSS variables in one file, with a value for each theme. Nothing else
  contains a color, and a test checks that.
- **This includes what we did not write:** CodeMirror, a layout manager, scroll bars, and form
  controls (with CSS `color-scheme`).
- **Each author's cursor color needs two values,** because one that is clear on white can vanish
  on black.
- **No flash.** The theme is set before anything is drawn, or a dark page would open white.
- **Tests run in both themes,** and check that text stands out enough from its background:
  4.5 to 1, as [WCAG](#accessibility) asks.
- High contrast, and themes that authors make themselves, can come later. They would only be
  more values for the same names.

Today's page has only light colors, written directly in [styles.css](../client/src/styles.css).
The first client replaces it.

## Accessibility

Some authors use only a keyboard, a screen reader, or large text. We aim for
[WCAG 2.2](https://www.w3.org/TR/WCAG22/), level AA, as a guide and not a promise. We do what is
cheap from the start and expensive later, and leave the rest until someone needs it.

- **Everything works from the keyboard.** Commands make this mostly automatic.
- **Use real buttons, lists, and headings.** For trees, tabs, and menus, follow the
  [ARIA patterns](https://www.w3.org/WAI/ARIA/apg/patterns/), with a
  [tested library](client-plan.md#libraries).
- **The focus stays where the author put it.** Other people and agents never move it. If what
  has the focus goes away, the focus moves to the nearest thing that is left, never to the top
  of the page.
- **Tab leaves a text.** It does not type a tab. F6 goes to the next region, as in VS Code.
- **Each editor has a name,** such as "Text, Act I, Scene 3". CodeMirror gives it none.
- **Say what changed, quietly:** that an agent has finished, or that edits are not being
  saved. Do not announce every "Saved", or other people's typing.
- **Never use color alone.** Cursors have names, and diffs also underline and strike through.
- It works at 200% zoom, in both [themes](#color-themes), and with less motion if the computer asks for it.
- **Tests find things by role and name,** as Playwright recommends. So a button with no name
  fails a test. Also check pages automatically with [axe](https://github.com/dequelabs/axe-core),
  and now and then try the client by hand with a screen reader.

DockView does not cover all of this. Its free version moves between tabs with the keyboard, but
cannot split, move, or resize them. Our commands have to. Whether it works well with a screen
reader is not tested.

### Keyboard in the Outline

As in VS Code: the arrow keys move through the nodes, and expand and collapse them. Enter opens
a node. So an author can move through a long play without opening every scene on the way.

### Small screens

We design for laptops and larger, and come back to tablets and phones once the main workflows
work. To leave that open, from the first line of CSS:

- **Nothing has a fixed width.** Regions have smallest and largest sizes, and share the rest.
- **Components adapt to the space they are in,** not to the window, with container queries. An
  editor in a narrow group has the same problem as one on a tablet.
- **Nothing needs a mouse.** Whatever appears when pointing at something can also be reached by
  keyboard and touch. Small buttons are at least 24 pixels wide and high.
- **Sizes of text and spacing follow the author's text size** (`rem`, not pixels).
- When the window is narrow, side bars will open over the editor, one at a time, and there will
  be one Editor Group. So no region may assume that another is visible.

## Special UI and Workflows

### Handling offline/not-connected

### Handling modal operations that should temporarily block editing
See [Messages and errors](#messages-and-errors) for when a dialog may appear.

### Handling signed out or loss of authentication
This is more error reporting, although it may offer a link to sign in.

### Sign In

### Ability to move a view or editor into a floating window, display full screen, open another browser tab on the same project.

### Switch Projects
