# Author Client

The SPA web client for human authors working with Cold Open.

Here are some design considerations.

- React SPA
- Uses a panel docking and layout library to provide capabilities similar to VS Code:
  - Static toolbar on top
  - Static mode bar on left
  - Static tree picker master to right of mode bar
  - Dynamic tiling of content space with vertical and horizontal splits
  - Content space tiles have tabs for open documents
  - Static conversation pane on right
- Panels (most made with TSX components)
  - Document tree display and select
    - Expand/collapse
    - Scroll to position when content tile is given focus
    - Click on node opens content tile
    - Ability to show information on diffs and editing clean/dirty via item highlighting and icons for collections.
  - Content host panel
    - Tabbed set of document editors
    - Functionality where opened documents are "ephermeral" until edited or tab is double clicked.
  - Document editor
    - Based on CodeMirror
    - Ability to make read only
    - Uses decorators to make markdown editing look more WYSIWYG
    - Live inline diff display
    - Annotation icons in right gutter
  - Conversation pane
    - Shows entire conversation history
    - Allow edit/submit/cancel of current turn
    - Displays "thinking" spinner and agent status commentary.
  - Annotations pane
    - Shows a list of annotations
    - Click on annotation opens content pane and scrolls to position and highlights annotated text.
    - Has button to insert annotation into chat
  - Fragments pane
    - Show list of fragments
- Data storage
  - LightningFS on IndexDB?
  - Data lifecycle management
- Panel configuration info stored in browser local storage
  - Open panels
  - Scroll positions?
  - Cursor position?
  - Selected annotations/fragment/etc.
  - Current selected content window and its text selection.
  - Modes (e.g. show live diffs toggle state)
- React state model (e.g. redux, etc.)
- Server CORS issues
- Authentication


  