# Building the client

**Status: proposal.** This is the order in which to build what
[client-ui.md](client-ui.md) describes, and how to structure and test it. Highlighted text is
an open question.

## Order

Each step ends with something that we can use on *Earnest*, and leaves `main` working.

| | An author can | What it settles | A treat |
| --- | --- | --- | --- |
| **1. Write** | Open a draft from a link, move through the Outline, and edit any text. Others type at the same time. "Saved" can be trusted. | State, links, commands, themes, accessibility, and the test setup, each with one real use | Dark theme, [other people's](client-ui.md#other-authors) cursors and dots, and a Text Editor for immersive writing |
| **2. Shape** | Add, move, rename, and delete scenes and beats, and undo it. Keep several editors open. Search the draft. Write notes. | Structural edits, notifications, tabs, focus when something disappears | Dragging scenes. Beats edited in place. |
| **3. Ask** | Write a request together, watch the agent work, see what changed, and undo it | Chat, diffs, landing | The whole idea of the product works for the first time |
| **4. Recover** | Search past versions and Chat. Look at any version, compare it, and bring back a scene or a line. | Versions, search on the server | Finding a line that you cut last month |
| **5. Share** | Sign in, invite someone, and work from anywhere | Hosting, membership, being signed out, backups | A real co-author |
| **6. Comfort** | Split the window, use a tablet, replace everywhere, check spelling, export to Word | DockView, or something simpler | |

- **Step 3 comes as early as it can,** because agents are the point of the product. It needs the
  structural edits of step 2.
- **Step 1 is narrow on purpose.** It has one editor, no tabs, and cannot change the structure.
  But it has one of everything that is hard to change later.
- **The order suits having one author.** If someone else is to use it, step 5 comes before step 4.
- **There are no backups yet.** Before writing anything here that you would miss,
  [export it](service.md#import-and-export) regularly to a folder that is backed up.

### What each step needs

| | From the service | From the design |
| --- | --- | --- |
| 1 | Nothing new, apart from answering `/drafts/…` with the page | Waves 1 to 3, which are done |
| 2 | [Stage 4](service.md#stages) | |
| 3 | Agents and Chat: [step 6](collaboration.md#next-steps) | Wave 4 |
| 4 | Reading and searching versions | Wave 4 |
| 5 | [Stage 5](service.md#stages), and a decision on sign-in and hosting | Wave 4 |
| 6 | | Wave 5 |

So step 1 can start now, while the design of wave 4 goes on.

### When each scenario first works

| Scenario | Step |
| --- | --- |
| Long writing alone, over days | 1, and 4 to get back what was lost |
| Two people in one scene | 1 on one computer, and 5 from anywhere |
| Brainstorming with an agent | 3 |
| An agent restructures while an author writes | 3 |
| "What did we say about this?" | 4 |
| Starting a play from nothing | 2 |
| Handing the finished play to someone else | 6. Until then, export from the [command line](service.md#import-and-export). |

## Structure

```text
client/src/
├─ workbench/   Layout, links, commands, and what the browser remembers.
│               No React and no DOM, so its tests need no browser.
├─ editors/     The Editor Area, the Node Editor, and the Text Editor.
├─ views/       The Outline, and later Chat, Search, and Annotations.
├─ parts/       Buttons, menus, notifications, and dialogs.
└─ theme/       Every color, size, and font, by name. The only place with colors.
```

`tests/boundaries.test.ts` checks what each folder may import, as it does for the core.
[State](client-ui.md#state) says who owns what.

**CSS.** Plain CSS, in three layers:

1. **Names** in `theme/`: CSS variables for colors, spacing, and text sizes, with a value for
   each [color theme](client-ui.md#color-themes).
2. **Layout:** one CSS grid for the regions of the window. Regions never set their own outer size.
3. **Components:** a CSS Module beside each one, which Vite supports already. Its class names
   cannot clash with others. It uses names from `theme/`, never a color.

**Styling React Aria.** Its components have no look. They are ordinary elements that say what state
they are in, and our CSS uses that:

```css
.item[data-focus-visible] { outline: 2px solid var(--focus); }
.item[data-selected] { background: var(--list-selected); }
```

Each one that we use is wrapped and styled once, in `parts/`. Everything else imports it from
there, never from the library. So one look applies everywhere, and we could replace the library.
We do not use Adobe's own theme (Spectrum), or Tailwind.

### Libraries

| For | Use | Why |
| --- | --- | --- |
| Text | CodeMirror and Yjs | Proven in the spikes |
| Trees, menus, tabs, dialogs | [React Aria Components](https://react-spectrum.adobe.com/react-aria/) | Keyboard and screen reader support, and no look of its own |
| State, links | Nothing | [Little code](client-ui.md#in-the-code), and ours to control |
| Splitting the window | Decide in step 6 | The Editor Area hides it |

We tried React Aria's tree with the whole of *Earnest*, open. The arrow keys move, and Enter or
a click opens, as we [decided](client-ui.md#keyboard-in-the-outline). All 181 rows were drawn in
0.2 seconds, and redrawn in 26 ms. It adds about 60 KB, compressed. We did not try it with a
screen reader, or try dragging.

## Testing

Yes, we use Playwright, but for as little as possible. Each thing is tested at the lowest level
that can catch it:

| Level | What it checks | With | Each test takes |
| --- | --- | --- | --- |
| **Logic** | Commands, links, layout, search, merging | Node | Milliseconds |
| **Service** | Saving, crashes, versions | Node and a real Postgres | Under a second, mostly |
| **Page** | What an author can do, from beginning to end | Playwright, our real server, and a real Postgres | 1 to 3 seconds |
| **Look** | Both themes, several widths, and large text | Playwright | 1 second for each page |
| **Agent** | Whether a real model does what was asked | The [cards](../eval/regression.md), on demand | 2 minutes for all |

Page tests use a pretend agent that follows a script, so they are fast and always the same.

### What page tests are for

One test for each promise that we make to an author, such as:

- What I typed is there after a reload, and "Saved" was true.
- Nothing I am reading or writing moves because of someone else.
- Back returns to the scene I was in.
- I can do all of this with only the keyboard.
- If Ana deletes the scene that I am writing in, I lose nothing.

### How they survive a new design

- **Find things as an author does,** by role and name: the button "Add scene", not a CSS class.
- **Each action is written once,** in a helper such as `app.openNode('Act I')`. When the way to do
  it changes, one place changes.
- **Check what matters, not where it is.** "The line that I am reading did not move" survives any
  redesign. "The button is at 240 pixels" does not.
- **Wait for something to happen, never for time to pass.**
- **No comparing of pictures at first.** Every small change in the look would fail, and people
  learn to accept the new picture without looking.

So what catches an ugly page? These checks, which do not care about the design:

- Text stands out from its background, in both themes, and nothing else fails
  [axe](https://github.com/dequelabs/axe-core).
- Nothing is cut off or scrolls sideways at 1280, 768, and 390 pixels wide, or with text twice as
  large.
- No color is written outside `theme/`.

CI also saves a picture of each main page in both themes, for people to look at. It never fails
because of them. Once the look settles, comparing a few may be worth it.

### How we keep it fast

| When | What runs | At most |
| --- | --- | --- |
| While working | The tests for what changed | 10 seconds |
| Every push | All logic, service, and page tests, in Chromium | 4 minutes |
| Every night | The same page tests in Firefox and WebKit (Safari), and the long random and crash tests | 30 minutes |
| When the agent sees something new | The cards, by hand | |

CI takes about 2.5 minutes today, and 1.5 of those are `npm test`.

- **Every page test has its own draft,** so they can run side by side. Importing *Earnest* takes
  23 ms. The `agent-landing` spike's 13 page tests share one draft, run one at a time, and take
  41 seconds.
- **If a level is over its limit,** move tests down a level, or delete those that never catch
  anything. Do not just raise the limit.
- **A test that sometimes fails is a bug.** Fix it or delete it. Do not run it again until it
  passes. [playwright.config.ts](../playwright.config.ts) does that once today, and should stop.
- **Break the code on purpose** to see that a test fails, as [AGENTS.md](../AGENTS.md) asks.
- A bug that reached a person gets a test, at the lowest level that would have caught it.

## Questions for later

None of these has to be answered before step 1, because of the reason given:

| Question | Why it can wait | Before |
| --- | --- | --- |
| How do we mark up a play: names, stage directions, emphasis? Markdown, or something for scripts, such as [Fountain](https://fountain.io)? | The words are stored as plain text either way. Only how they are drawn would change. | Step 2 or 3 |
| What if a project is much longer than a play? The browser loads all of it. | *Earnest* is 130,000 characters, and 50 times that could still be searched in about a second. Loading a large one is not tested. | A novel |
| What if a page stays open while the server is updated? | There is one author, who can reload | Step 5 |
| Should unsaved words survive closing the browser while offline? | Yjs can also save to the browser's storage. That could be added in one place, `DraftConnection`. | Step 5 |
| Who are you, before there is sign-in? | The server already takes a name from the address. Each browser tab can choose one, so that one person can play two. | Step 5 |
