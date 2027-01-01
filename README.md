# cold-open

**Experimental — not ready for writing projects.**

cold-open is an early prototype for a writing workspace. The server can store
projects and lets several people edit one at once, but its page does not use that
yet: it only shows the state of development. There is no editor and no AI
integration.

See the [design notes](docs/design.md) for ideas, not a committed roadmap.

## Run locally

Requires Node.js 22.18 or newer and npm.

```sh
npm install
npm run dev
```

Open the printed URL (by default, <http://127.0.0.1:3000>). Stop with Ctrl+C. This
also starts a Postgres database, and keeps its data in `.data/`.

To run the built server with a database of your own:

```sh
npm run build
DATABASE_URL=postgres://user:password@localhost:5432/coldopen npm start
```

To choose a port, add `-- --port 4000`; use `--port 0` for an available port. The
server listens only on the local machine, because there is no sign-in yet.

Once published to npm, the package will also support `npx cold-open`, or
`npm install -g cold-open` followed by `cold-open`. It needs `DATABASE_URL` too. Use
`cold-open --help` for options.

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
