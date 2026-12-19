# Author Client

The SPA web client for human authors working with Cold Open.

- React SPA
- Uses a panel docking and layout library to provide capabilities similar to VS Code:
  - Static toolbar on top
  - Static mode bar on left
  - Static tree picker master to right of mode bar
  - Dynamic tiling of content space with vertical and horizontal splits
  - Content space tiles have tabs for open documents
  - Static conversation pane on right
- Panels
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
  - Conversation pane
    - Shows entire conversation history
    - Allow edit/submit/cancel of current turn
    - Displays "thinking" spinner and agent status commentary.
  - Annotations pane
  - Fragments pane
  - 