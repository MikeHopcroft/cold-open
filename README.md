# cold-open

**Experimental — not ready for writing projects.**

cold-open is an early prototype for a writing workspace. This version only
provides a CLI and local web server that display a development-status page.
There is no editor, project storage, or AI integration. It does not create or
save documents.

Installing and running it lets you check that the CLI and local web server work.
See the [design notes](docs/design.md) for ideas, not a committed roadmap.

## Run locally

Requires Node.js 22.18 or newer and npm.

```sh
npm install
npm run build
npm start
```

Open the printed URL (by default, <http://127.0.0.1:3000>). Stop with Ctrl+C.
To choose a port, run `npm start -- --port 4000`; use `--port 0` for an available
port. The server listens only on the local machine and does not open a browser
or create project files.

Once published to npm, the package will also support `npx cold-open`, or
`npm install -g cold-open` followed by `cold-open`. Use `cold-open --help`
for options.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md) for build and test commands, and the
[architecture](docs/architecture.md) for the source layout.

## Packaging

`npm pack` builds a tarball containing compiled output, package metadata, this
README, and the MIT license. Source, tests, and design documents are excluded.
Nothing is published automatically.

The npm lockfile is temporarily ignored until it can be generated and validated
against the public npm registry. Before publishing, verify package-name
availability, review `npm pack --dry-run`, and validate the tarball.
