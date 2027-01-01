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
├─ server/          The CLI and HTTP server, Node only. Later it serves /git/
│                   and forwards /model/.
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
│                          and merge.ts makes random edits and checks merges
├─ docs/            Design notes and this document.
└─ spikes/          Frozen experiments. Not part of the application.
```

## Environments and type checking

| Configuration | Checks | Types available |
| --- | --- | --- |
| [tsconfig.core.json](../tsconfig.core.json) | `core/` and `agent/`, except tests and `agent/node/` | ES2023 and [core/env.d.ts](../core/env.d.ts) only |
| [tsconfig.json](../tsconfig.json) | `server/`, `tests/`, `eval/`, `agent/`, `fixtures/`, core tests, tool configs | ES2023 and Node |
| [tsconfig.client.json](../tsconfig.client.json) | `client/src/` | ES2023, DOM, Vite |
| [tests/browser/tsconfig.json](../tests/browser/tsconfig.json) | the browser harness page and worker | as tsconfig.client.json |
| [tsconfig.server.json](../tsconfig.server.json) | `server/`, compiled to `dist/` | as tsconfig.json |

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
