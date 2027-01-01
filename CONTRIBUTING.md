# Contributing

How to build, test, and change cold-open. The [architecture](docs/architecture.md)
describes the source tree and the rules for code that runs in both browsers
and Node.

## Setup

Requires Node.js 22.18 or newer and npm.

```sh
npm install
npx playwright install chromium --no-shell
```

The second command installs full Chromium for the end-to-end tests, without
the separate headless shell. Run it again after Playwright is updated, because
each version needs its own Chromium. On Linux, add `--with-deps`.

## Commands

- `npm run dev`: start Postgres, the server, and the client with hot reload, all on
  <http://127.0.0.1:3000>. The first time, it adds *Earnest*, to have something to
  open. The data stays in `.data/`; delete that to start again. Restart it after
  changing the server.
- `npm run build`: typecheck and build the server and client into `dist/`.
- `npm run typecheck`: check application, configuration, and test types,
  including the core's browser-and-Node configuration.
- `npm test`: build; run the core, agent, test-support, and fixture unit
  tests; test HTTP serving, storage, and the core's type boundaries; and install
  and launch a packed tarball from outside the repository.
- `npm run test:e2e`: build and run Chromium tests against the packaged-style
  HTTP server. Tests use full Chromium in headless mode. Playwright starts and
  stops the server automatically.
- `npm run test:browser`: run the core in Chromium, in a Web Worker on
  LightningFS, through a harness page that Playwright serves with Vite.

GitHub Actions runs all of these except `dev` on each pull request, and on each
push to `main`, with the oldest Node.js version that we support
([ci.yml](.github/workflows/ci.yml)). There is no lockfile, so it can install newer
packages than you have.

Coding agents follow [AGENTS.md](AGENTS.md).

Many tests start a temporary Postgres from the npm package
`embedded-postgres`. To use another copy, set `POSTGRES_BIN` to the folder that
holds `initdb` and `postgres`. Some of them kill the server at every step, and at
random. After changing how the server stores or confirms anything, run more of those:

```sh
KILLS=200 node --test server/crash.test.ts        # the storage code alone: about 4 minutes
KILLS=200 node --test server/live-crash.test.ts   # the whole server: about 2 minutes
```

On a Mac, put `caffeinate -i` in front, because sleep makes them fail.

## Where things go

Client source lives in `client/src/`, the CLI and HTTP server in `server/`,
and code shared by browsers and Node in `core/`. Unit tests live beside the
code they exercise; tests that span the app live in `tests/`, including
browser tests in `tests/e2e/` and the package smoke test in
`tests/package.test.ts`. See the [architecture](docs/architecture.md) for
the full layout.

The server serves the page, a small API, and live editing, as
[service.md](docs/service.md) describes. The page does not use them yet, and there is no
AI integration. React is bundled at build time. Add a library as a regular dependency only when compiled server code imports it;
see [dependencies](docs/architecture.md#dependencies).

## Running the agent

The agent uses a model deployment in an Azure AI Foundry project, signed in
with `az login`. Pass the configuration in the environment only, never in a
file:

```powershell
$env:FOUNDRY_ENDPOINT = '<project endpoint>'
$env:FOUNDRY_DEPLOYMENT = '<model deployment>'
$env:FOUNDRY_TENANT = '<tenant, if not az login''s default>'
node agent\node\run.ts "What is the third scene of Act II?"
```

- `node agent/node/run.ts`: one request against `fixtures/earnest`, read only
  unless `--dir <repository> --writable` names a disposable repository.
- `node eval/run-agent.ts`: the [regression set](eval/regression.md), within
  the deployment's quota.
- `node eval/run-scenario.ts`: the author-and-agent scenario
  ([eval/scenario.ts](eval/scenario.ts)) with the live model.

These are not part of `npm test`, which never needs Azure access; the tests
use scripted models instead.

## Conventions

- TypeScript is strict. Node runs `.ts` files directly; import them by
  relative path with the `.ts` extension.
- Import Node built-ins with the `node:` prefix.
- Never write credentials, endpoints, or tenant IDs to files in the
  repository; pass them in environment variables.
