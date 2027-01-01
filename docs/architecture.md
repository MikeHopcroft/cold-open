# Architecture

**Status: being populated.** The code is being ported from the
[browser-git-authoring spike](../spikes/browser-git-authoring/findings.md),
which is frozen. Folders marked *planned* do not exist yet.

cold-open is one npm package. Its code is split into folders by where it
runs, and each environment has its own TypeScript configuration, so the type
check enforces the boundaries.

## Source tree

```text
cold-open/
├─ .github/         Checks for pull requests, and the setup for Copilot cloud
│                   agent, which also follows AGENTS.md.
├─ core/            Browser and Node. The project model, edits, annotations,
│                   changes, merging, the write-ahead journal, Git history,
│                   and ProjectSession (session.ts), the API that the UI,
│                   scripts, and agents share.
│  ├─ project.ts    The model: a tree, whose text fields hold only text IDs,
│  │                and the words of each text by ID.
│  │                Any node can have any fields.
│  ├─ guides.ts     What each type of node usually holds. Advice, apart from
│  │                the form of annotations. See type-guides.md.
│  ├─ characters.ts  Which texts are valid, and where they may be cut. See
│  │                "Characters" below.
│  ├─ files.ts      Converts a project to and from project.json and files/,
│  │                for import, export, and Git. Nothing else in the core
│  │                knows which texts are in files.
│  ├─ merge.ts      Merges two sets of changes to a project, and reports what
│  │                conflicts. It knows nothing about storage. textmerge.ts
│  │                does this for one text, comparing whole words.
│  ├─ storage.ts    ProjectStorage: how a session saves edits and looks at
│  │                history. The tools know nothing else about storage.
│  ├─ git-storage.ts  Provides it for a Git repository, with journal.ts and
│  │                history.ts, and opens a session on one (openRepository).
│  ├─ env.d.ts      The globals that browsers and Node both provide.
│  ├─ fs.ts         ProjectFilesystem: the filesystem operations the core
│  │                needs from its host (native fs, memfs, LightningFS).
│  ├─ paths.ts      Path joining and absolute-path checks for every platform.
│  └─ hash.ts       SHA-256 (@noble/hashes), identical in browsers and Node.
├─ agent/           Browser and Node: the agent loop (loop.ts), the tool adapter
│  │                that hides revisions (adapter.ts), tool definitions
│  │                (tools.ts), rate limiter, and instructions.ts, which takes
│  │                the instructions from brief.md, the agent brief.
│  └─ node/         Node only: the Foundry client signed in with az login
│                   (foundry.ts), quota lookup, transcripts, loading the brief
│                   from disk, and run.ts, which runs one request.
├─ eval/            Node only: the regression set (regression.ts, regression.md)
│                   and its checks, the live-model runners (run-agent.ts,
│                   run-scenario.ts), run statistics, the stage 4 scenario
│                   (scenario.ts), and results in runs/.
├─ fixtures/        Projects for tests, evaluation, and client development.
│                   earnest/ is the spike's canonical fixture; earnest.test.ts
│                   checks it against the original source in spikes/earnest.
├─ client/          The React web client, built with Vite. Later it hosts the
│                   project worker and the agent.
├─ live/            Browser and Node: what the browser and the server share for
│                   live editing. Separate from the core because it needs Yjs.
│  ├─ connection.ts  A browser's live copy of a draft, and what "Saved" means.
│  ├─ messages.ts   What browsers and the server tell each other beside Yjs.
│  └─ anchors.ts    Where an annotation is attached, as Yjs positions.
├─ server/          Node only: the server, and storage in Postgres, as
│  │                service.md describes.
│  ├─ cli.ts        Starts it.
│  ├─ app.ts        Puts it together: the page, the API, and live editing on one
│  │                port, while this is the only server.
│  ├─ http.ts       Serves the built page, and passes requests to the API.
│  ├─ live.ts       Live editing, through Hocuspocus.
│  ├─ lock.ts       Lets only one server at a time open drafts.
│  ├─ database.ts   Connections, transactions, and the tables.
│  ├─ drafts.ts     A live draft: loading and locking it, and folding.
│  ├─ edits.ts      Saving what people type.
│  ├─ versions.ts   Saving, reading, and restoring versions.
│  ├─ policy.ts     When to save a version and when to fold. housekeeping.ts
│  │                does it.
│  ├─ stats.ts      A report on what is stored. timings.ts records how long
│  │                work takes.
│  ├─ projects.ts   Projects and people.
│  ├─ model.ts      Converts between a version and the core's model, which
│  │                keeps annotations in the tree.
│  └─ transfer.ts   Import and export, from the command line.
├─ dev/             Only for development and tests: start.ts is `npm run dev`, and
│                   postgres.ts runs a Postgres from an npm package.
├─ tests/           Tests that span the app, rather than one module.
│  ├─ boundaries.test.ts   checks that core code cannot use Node or the DOM,
│  │                       and that the agent tools do not reach Git
│  ├─ package.test.ts      installs and runs the packed package
│  ├─ e2e/                 Playwright tests of the client and server
│  ├─ browser/             The core in Chromium: a harness page and worker
│  │                       (harness/) that run it on LightningFS, driven by
│  │                       Playwright (core.spec.ts); see browser-storage.md
│  └─ support/             Node-only helpers for tests: workspace.ts creates
│                          disposable fixture repositories with guarded cleanup,
│                          merge.ts makes random edits and checks merges, and
│                          live.ts pretends to be a browser
├─ docs/            Design notes and this document.
└─ spikes/          Frozen experiments. Not part of the application.
```

## Environments and type checking

| Configuration | Checks | Types available |
| --- | --- | --- |
| [tsconfig.core.json](../tsconfig.core.json) | `core/`, `live/`, and `agent/`, except tests and `agent/node/` | ES2023 and [core/env.d.ts](../core/env.d.ts) only |
| [tsconfig.json](../tsconfig.json) | `server/`, `dev/`, `tests/`, `eval/`, `agent/`, `fixtures/`, core tests, tool configs | ES2023 and Node |
| [tsconfig.client.json](../tsconfig.client.json) | `client/src/` | ES2023, DOM, Vite |
| [tests/browser/tsconfig.json](../tests/browser/tsconfig.json) | the browser harness page and worker | as tsconfig.client.json |
| [tsconfig.server.json](../tsconfig.server.json) | `server/`, compiled to `dist/` with what it uses of `core/` and `live/` | as tsconfig.json |

`npm run typecheck` runs the first three; `npm run build` also compiles the
server.

Rules for code checked by `tsconfig.core.json`:

- No Node modules, Node globals such as `Buffer` or `process`, and no DOM.
  [tests/boundaries.test.ts](../tests/boundaries.test.ts) confirms the
  configuration rejects them.
- Import Node built-ins anywhere in the repository with the `node:` prefix.
  A bare name such as `events` can resolve to an npm polyfill, which the
  boundary check would not catch.
- A global may be used only if both browsers and Node provide it and it is
  declared in `core/env.d.ts`, with only the parts the code uses.
- Hosts supply what differs between environments: the filesystem, the
  instructions text, the model client. The core and agent code take these as
  parameters.
- Shared agent code never imports from `agent/node/`. The check enforces
  this too: it follows imports, so a Node-only file reached that way fails it.
- Paths inside the core use forward slashes, joined with
  [core/paths.ts](../core/paths.ts), which refuses empty, `.`, `..`, and
  multi-level segments. Absolute paths may be POSIX (`/…`), Windows drive
  (`C:/…` or `C:\…`), or UNC (`\\server\share`). Node accepts forward
  slashes on Windows.
- `mkdir` is called without options, because LightningFS has no recursive
  mode; the core creates nested folders one level at a time, below a folder
  it knows exists.

`core/env.d.ts` is included only by `tsconfig.core.json`. Configurations that
include Node or DOM types must not include it, because its declarations would
clash with theirs.

## Characters

What a reader sees as one character can be several parts in memory. There are three
ways to go wrong, and a rule for each. [core/characters.ts](../core/characters.ts) is the
only code that decides what is valid and where a text may be cut.

| | Example | If we get it wrong | Rule |
| --- | --- | --- | --- |
| **Surrogate pair** | 🎭 is two code units | Half of it is not valid text, and Yjs and UTF-8 replace it with `�` | **No text ever holds half a pair.** |
| **Cluster** | é as `e` and an accent, a family emoji, a flag, a skin tone | Each part is valid, but it looks wrong | **Our code never cuts inside one.** |
| **Equivalence** | é as one code point or two | Equal words do not match | **Store what was typed, and normalize only to compare.** |

All positions are UTF-16 code units, as in JavaScript, Yjs, and CodeMirror. Text also has
only `\n` line breaks, because CodeMirror counts `\r\n` as one character and Yjs as two, so
every later position would be wrong. It has no `\0`, which Postgres cannot store in a text
column.

### Why the first rule holds

If a text is valid, and an edit puts valid text between two positions that are not inside
a pair, then the result is valid. So damage can come only from invalid text that enters,
or from a position inside a pair. These are all of the sources:

| Source | Why it is safe |
| --- | --- |
| Imported files, and edits by agents | The core validates the result |
| Text edits from a browser | They are sent as UTF-8, which cannot hold half a pair. By then the damage would be done, so the editor must prevent it. |
| Other messages from a browser: notes, and where they are attached | **The service must check them.** JSON can hold half a pair, and a position can be anywhere. See [service.md](service.md#checking-what-browsers-send). |
| Searching for a quote, and splitting lines | The first and second halves of pairs use different values, so valid text can match only whole pairs |
| The diff library | It avoids pairs. We test this, because we rely on it. |
| The word-by-word merge | It works with whole clusters |
| Annotations, as text changes | They move only to the ends of changes |
| What the browser changed in the editor | **CodeMirror compares code units**, so it can report half an emoji. Each editor must widen the change, as [editor.tsx](../spikes/agent-landing/page/editor.tsx) does. |
| Cutting after a number of characters, for previews | It uses `cutBefore` and `cutAfter` |

New code that gets a position in any other way belongs in this table.

### What the second rule cannot promise

Two people typing next to each other can make a new cluster: 🇺 and 🇸 become 🇺🇸. Nobody
can prevent that, and nothing is damaged: the text is valid, and everyone sees the same.
The rule is only about where our own code cuts. Which parts form a cluster also changes
as Unicode grows, so `Intl.Segmenter` decides, and a server and a browser may disagree
about a new emoji. That affects only how something looks.

The tests try every short combination of each *kind* of character, because clusters
depend on the kind and not on the character.

## Imports

Use relative imports with the `.ts` extension, for example
`../core/session.ts`. Node runs TypeScript directly, Vite bundles it, and
`rewriteRelativeImportExtensions` rewrites the extension when the server is
compiled. Subpath imports such as `#core/…` are not used: the compiler
rewrites extensions only in relative imports, so compiled server code would
import `.ts` files.

## Dependencies

The published package contains only `dist/`: the compiled server and the
prebuilt client bundle. Libraries used only by the client are bundled into
it by Vite, so they are development dependencies, as React is. A library
becomes a regular dependency when compiled Node code in `dist/` imports it at
run time, for example when the server first uses the core.

Files other than TypeScript, such as the agent brief in Markdown, are not
copied into `dist/`. Compiled code that loads one needs a build step to copy
it, tested by [tests/package.test.ts](../tests/package.test.ts).

## Tests

- **Unit tests** live beside the code they test (`core/edit.test.ts`) and
  run in Node with `node --test`.
- **Cross-cutting tests** live in `tests/`: the boundary and package checks,
  Playwright tests of the app in `tests/e2e/`, and the core in Chromium in
  `tests/browser/` ([findings](browser-storage.md)).
- Tests that need the live model are scripts in `eval/`, not part of
  `npm test`, so tests never need Azure access.

## Platforms

The code must run on Windows, macOS, and Linux. It is tested on Windows for
now; continuous integration on Linux will follow.
