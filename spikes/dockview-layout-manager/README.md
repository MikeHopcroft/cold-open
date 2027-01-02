# DockView layout manager

Can DockView meet ColdOpen's workspace layout needs with a focused React
integration that is usable, maintainable, and straightforward to persist?

**Status: prototype evaluated; investigate further before adoption.**

## How success will be judged

The spike succeeds if a small project-specific prototype demonstrates that:

- The intended workspace panels can be arranged with the required splits,
  tabs, activation, and resizing behavior.
- A layout can be saved and restored without losing panel identity or producing
  invalid layouts when panels change.
- The interactions work for the project's target input methods, including
  keyboard navigation, and do not introduce unacceptable accessibility or
  usability problems.
- The integration fits the existing client architecture without excessive
  custom layout machinery, and its dependencies and limitations are acceptable.

Record concrete gaps and tradeoffs as well as successful cases. If a
requirement cannot be demonstrated, treat that as a result to investigate,
not as evidence that DockView supports it.

## Workspace scope

The default layout puts **Outline** on the left, **Draft** and **Annotations**
in center tabs, and **Agent conversation** on the right. **History** is available
but not open by default. These are representative surfaces, not production
editors, tools, or data sources.

- **Required for this evaluation:** side-by-side and stacked groups, tabbing
  and activation, resizing, closing and reopening, and restoring the arrangement
  by stable panel ID. Mouse and keyboard users should be able to perform the
  essential actions without requiring a drag gesture. Trackpad behavior is
  expected to use the mouse path but was not separately verified.
- **Optional or not yet specified:** touch/pen docking, floating panels,
  popouts, pinning, layout undo, and syncing layouts across devices. A compact
  layout for touch-sized screens is a separate product decision, not implied
  by the availability of touch events.

## Run the prototype

From the repository root, using Node.js 22.18 or newer:

```sh
cd spikes/dockview-layout-manager
npm install
npm run dev -- --host 127.0.0.1
```

Open the local URL printed by Vite. A fresh browser profile starts with the
default arrangement. `npm test` typechecks the spike and tests the snapshot
logic; `npm run build` typechecks and builds the standalone site. No server,
root install, other spike, or production data is required.

## Reproduce the browser checks

Observed with Dockview 8.11.1, React 19.3.1, and Chromium 158 on Linux
(1280 × 900 for desktop pointer and keyboard checks).

| Try this | Observed result |
| --- | --- |
| Click **Annotations**, then drag its tab to the center of the Outline panel. Reset and drag it near the bottom inside edge of Outline instead. | Click activated the tab; center drop made it an Outline tab, while the bottom-edge drop created a fourth group. |
| Reset and drag the sash on the right of Outline 70 px to the right. Select **Outline**, then focus **Wider** and press Enter. | Outline grew from 210 to 280 px by pointer and to 320 px by the keyboard control. The native sash had no separator role and was not a tab stop. |
| Use Tab to reach the **Draft** tab. Press Right Arrow, then Home, then End. Press Enter. | Focus moved to Annotations, back to Draft, then to Annotations again. Selection did not follow focus; Enter activated Annotations. The accessibility tree exposed tablists, tabs, selection, named tabpanels and status regions. |
| Use Tab to reach the panel selector, choose **History**, then use Space or Enter on **Split below**. Close History using its tab's close button. Reopen it with **Place as tab**; activate a different group's tab and use **Place as tab** again with History still selected. | The host controls created a stacked split, reopened the same panel ID, and moved the existing panel into the active group without dragging or duplicating it. Placement is a two-step interaction: choose the target by activating it, then choose the source in the toolbar. |
| Resize Outline and open History with **Split below**. **Save layout**, close History, then **Restore JSON**. Reload at the same viewport size and save again. | The Dockview JSON matched before and after reload: split tree, sizes, panel IDs, tab order, and active group/tab. Closing all tabs, saving, and reloading also restored an intentionally empty layout. |
| Replace the snapshot text with `{` and choose **Restore JSON**. Then choose **Load legacy example** and **Restore JSON**. | Invalid JSON left the workspace unchanged. The legacy example mapped `story` to `draft` and used the current title and renderer. It removed `notes` and `retired`, fell back to Draft within its group and Outline as the active group, and left newly available History closed. |

Setting the `cold-open:dockview-spike` local storage entry to `{` in browser
DevTools and reloading left the default layout open and reported a startup
restore error. **Save layout** replaces the broken entry.

With Chromium touch emulation (1000 × 800), tapping the Annotations tab and its
close button worked, and dragging a sash widened Outline from 210 to 260 px.
An emulated long-press tab drag to Outline did not dock the tab. That does not
establish behavior on real touch or pen hardware. Screen-reader announcements,
focus recovery after close/restore, real editor shortcut conflicts, browser
zoom and narrow layouts, other browsers, and real touch/pen remain unverified.

## Persistence and integration

- `toJSON()` / `fromJSON()` cover arrangement, not document state. **Save
  layout** writes one snapshot to this browser's `localStorage` and exposes an
  editable copy. Reload reads the saved copy; **Restore JSON** and **Reset
  workspace** do not overwrite it. Treat the scratch draft as disposable.
- The snapshot version belongs to the host. The parser bounds input size and
  grid depth, checks sizes and group/panel references, and rebuilds a docked
  grid using only current allowlisted definitions. Missing catalog entries are
  pruned and empty groups dropped; a dangling reference is instead corruption.
  If only retired panels remain or the version is unsupported, restore is
  refused. The prototype has rollback/defaults paths for a `fromJSON()` error;
  those paths were not forced in the browser checks.
- Pruning can change split proportions. Floating, popout, and other advanced
  metadata are not restored. Before production, test saved fixtures across
  library upgrades and viewport sizes, scope storage by workspace/user, and
  keep editor content and undo state outside Dockview's panel lifecycle.
- [Dockview 8.11.1](https://github.com/dockview/dockview/releases/tag/v8.11.1)
  was released December 3, 2026, with [upstream activity on December 31](https://github.com/dockview/dockview/commit/564f15bbc09086baacd0af55c4b18fed85a1d4a1).
  That's evidence of recent maintenance, not a support guarantee. The React
  package is [MIT](https://github.com/dockview/dockview/blob/v8.11.1/packages/dockview-react/LICENCE.md);
  retain the license notice when distributing it. The separate Enterprise
  package uses a commercial license.
- The [React integration](https://github.com/dockview/dockview/blob/v8.11.1/README.md#L62-L89)
  needs a component registry, the Dockview CSS/theme, and a sized container.
  React and React DOM peer ranges cover 16.8 through 19. No separate state
  library or custom grid is needed. The whole spike build measured about
  639 kB minified JS (167 kB gzip) and 136 kB CSS (11 kB gzip), including React
  and the prototype. Vite flagged the JS chunk size; this is not a measurement
  of incremental cost over the production client.
- The MIT package's [tab accessibility](https://github.com/dockview/dockview/blob/v8.11.1/packages/docs/docs/advanced/accessibility.mdx)
  is distinct from its [Enterprise keyboard docking and group shortcuts](https://github.com/dockview/dockview/blob/v8.11.1/packages/docs/docs/advanced/keyboard.mdx).
  The spike uses only MIT code. The host owns its keyboard placement and resize
  controls, their discoverability and focus behavior, and an accessible
  alternative to gestures. Tab navigation alone does not cover these needs.

## Recommendation

**Investigate further.** Dockview covers the basic docked-grid and persistence
cases without a custom layout engine. Before adopting, try the MIT package
with the real editor and an accessible panel command surface. Verify
screen-reader feedback and focus after moving, closing, and restoring panels;
then test upgrade and resize cases with saved fixtures. Decide whether the
host controls are sufficient before considering a commercial keyboard module.
