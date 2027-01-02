# Instructions for coding agents

cold-open is an app for writing plays, where several authors and AI agents work on
one draft. We are moving it from Git in the browser to Postgres, with text in Yjs.

Read these before you change anything:

- [docs/collaboration.md](docs/collaboration.md): the design we are building, and its
  [next steps](docs/collaboration.md#next-steps). Where another document disagrees, this
  one is right.
- [docs/architecture.md](docs/architecture.md): the source tree, and what code in each
  folder may use.
- [docs/client-ui.md](docs/client-ui.md), if you change `client/`: the names to use, and rules
  such as light and dark colors, keyboard use, and where errors appear.
- [CONTRIBUTING.md](CONTRIBUTING.md): commands and conventions.
- [spikes/README.md](spikes/README.md#rules-for-new-spikes): the rules for spikes, if you
  touch one.

## Set up

Needs Node.js 22.18 or newer.

```sh
npm install
npx playwright install chromium --no-shell   # add --with-deps on Linux
```

To work on the `agent-landing` spike, run both commands again in
`spikes/agent-landing`. Its version of Playwright can differ, and then needs its own
Chromium.

Never commit `package-lock.json`. It is ignored for now, because it can contain
addresses that only work on one network.

## Check your work

| Command | When |
| --- | --- |
| `npm run typecheck` | Always |
| `npm test` | Always |
| `npm run test:browser` | If you changed `core/` |
| `npm run test:e2e` | If you changed `client/` or `server/` |
| `npm test` and `npm run test:page`, in `spikes/agent-landing` | If you changed that spike, or something in `core/` that it uses |

- If you changed how the server stores anything, also run the crash tests for longer. See
  [CONTRIBUTING.md](CONTRIBUTING.md#commands).
- `test:browser` prints a ✘ for its sixth test even when everything passes, because
  that test is expected to fail. Go by the summary line.
- **Break your own code to check the tests.** For each rule that you add or move, break
  it in a separate copy of the repository, and confirm that a test fails. If none does,
  add one. Say in your summary what you tried.
- Running the agent with a real model needs Azure credentials, which cloud agents do
  not have. If a change affects what the agent sees (`agent/`, or the results of its
  tools in `core/session.ts`), say that the
  [regression cards](eval/regression.md) still need to be run.

## Rules

- **Text IDs mean nothing.** Compare them, but never take them apart or build them from
  other values. Only the import in `core/files.ts` makes predictable ones.
- **Agents that write with the app never see text IDs.** They use addresses, such as
  `script/acts/act-i/title`.
- **Never cut text at a position that could be inside a character.** Use
  `core/characters.ts`, and see [the rules](docs/architecture.md#characters).
- **`core/` runs in browsers and Node.** It cannot use Node modules or the DOM, and
  never imports from `agent/`, `tests/`, or `spikes/`, except in its tests, which may use
  `tests/support/`.
- **Keep [agent/brief.md](agent/brief.md) and [agent/tools.ts](agent/tools.ts) in
  step.** They describe the same tools.
- **Do not change `fixtures/earnest`** to make a test pass.
- **Frozen spikes stay as they are,** even if a change to the core breaks them.
- Never write credentials, endpoints, or tenant IDs to a file.

## How we work

- Do what was asked, completely, and nothing else. Mention other problems instead of
  fixing them.
- Prefer the simplest design that works. Remove code that is no longer needed.
- If the task rests on something that turns out to be wrong, or needs a design decision
  that nobody has made, stop and say so. Do not pick an answer quietly.
- Say what you did not test, and what you are unsure of.
- Update the documents that your change makes wrong, including the source tree in
  `docs/architecture.md` and the steps in `docs/collaboration.md`.
- **Write plainly,** in documents, comments, commits, and pull requests: short sentences,
  common words, and the outcome first. Add a comment only where the code cannot explain
  itself.
- **Commit messages** have a short title that says what the commit does, such as "Put
  back removed nodes with their original IDs", and then a few lines about why.
- In a local session, commit only when asked. A cloud agent commits to its own branch
  and opens a pull request.
