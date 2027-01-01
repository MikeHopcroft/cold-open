# The service

**Status: stages 1 to 3 are built. The [open decisions](#open-decisions) come later.** This is the
design for step 5 of the
[next steps](collaboration.md#next-steps): how we build the service that
[collaboration.md](collaboration.md) describes. It covers what that document leaves open
and what the spikes did not need.

## Summary

- One Node server provides the page, the API, and live editing on one port. All state is
  in Postgres.
- Most of the code exists. The `live-draft` and `agent-landing` spikes tested it, and we
  port it with its crash tests.
- For now, **no edit is ever deleted**, except with its whole project.
- A version is saved 5 minutes after the last edit, every 15 minutes while people keep
  editing, and before anything risky. One function decides, so the rules are easy to change.
- Only one server runs at a time, and Postgres makes sure of it.
- Messages from browsers are checked. Bad characters in someone's writing are corrected,
  and never stop it from being saved.

## Open decisions

| Decision | Recommendation | Needed before |
| --- | --- | --- |
| Who may do what in a project | [Members edit everything, and owners manage it](#people-and-access) | Stage 5 |
| How people sign in, and where it is hosted | None yet. See [below](#people-and-access). | Stage 5 |

## Parts

```text
live/               Browser and Node: how they talk to each other.
├─ messages.ts      Every message, and the checks on it.
├─ anchors.ts       Where annotations are attached, as Yjs positions.
└─ connection.ts    A browser's live copy of a draft, and what "Saved" means.
server/             Node only.
├─ cli.ts           Starts it.
├─ app.ts           Puts it together on one port, while this is the only server.
├─ http.ts          Serves the page, and passes requests to the API.
├─ lock.ts          Lets only one server at a time open drafts.
├─ database.ts      Connections, transactions, and the tables.
├─ drafts.ts        A live draft: loading and locking it, and folding.
├─ edits.ts         Saving what people type.
├─ versions.ts      Saving, reading, and restoring versions.
├─ policy.ts        When to save a version, and when to fold edits.
├─ housekeeping.ts  Does what the policy says, regularly.
├─ timings.ts       Records how long work takes.
├─ stats.ts         A report on what is stored, and how fast it is.
├─ live.ts          Live editing, through Hocuspocus.
├─ structure.ts     Which structural edits are allowed.
├─ projects.ts      Projects and the people in them.
├─ model.ts         Converts between a version and the core's model.
├─ transfer.ts      Import and export.
└─ people.ts        Who someone is, and what they may do.
```

`live/` is separate from `core/`, because it depends on Yjs and Hocuspocus, and the core
should not. The server's tests use `connection.ts` too, so they test what browsers will
run.

**What goes over which connection.** Text, cursors, structural edits, and annotations use
the WebSocket, because their order matters. Everything else uses ordinary HTTP requests:
listing and creating projects, listing and reading versions, restoring one, import, and
export.

## Storage

The tables are those of the `agent-landing` spike, with these changes:

| Change | Why |
| --- | --- |
| Add `person`, `project`, and `member`. Each draft belongs to a project and has a name. | The spike had only drafts |
| Record people by ID, not by name | Names change |
| Keep `content` separately for each project | Deleting a project can then delete its text, without checking whether another project shares it |
| Each text edit records the first version that includes it | It says who wrote what in each version |
| Each version records why it was saved | The history can say "before Ana deleted a scene" |
| Mark folded edits, instead of deleting them | See [below](#keeping-every-edit) |
| Store a draft's first text as an edit too | Otherwise the edits alone are not enough to build a snapshot again |
| Each text edit records how many characters it added and deleted | The policy and the report need it |
| Give an annotation's body a random text ID | The spike builds it from the annotation's ID |

Runs, landings, and conversations come with step 6.

Changes to the tables are numbered steps in `database.ts`. Each runs once, in order, when
the server starts.

### Keeping every edit

Loading a draft applies every text edit since the last snapshot, so old edits must be
folded into the snapshot now and then. Folding marks them, and does not delete them:

- **A mistake in folding cannot lose anyone's writing.** The snapshot can be built again.
- **Any moment can be recovered**, not only the saved versions. That suits our first
  priority, text that its author could never write again. At first this is done by hand.
- **It costs little.** An hour of steady typing takes about 1.4 MB on disk, so a thousand
  hours is about 1.4 GB. Until Postgres cleans up after itself, it can briefly be more.
- **It slows nothing down.** With 2 million folded edits in the table, loading 10,000
  others took 4.3 ms instead of 3.7 ms.

Deleted words already stay in versions, so this changes little for privacy: as planned,
only deleting the whole project removes them.

**Changing our minds is easy.** Loading a draft and saving a version never read folded
edits, so deleting some of them later, for example after a year, affects nothing else. It
would be one query. We do not write it now, because code that deletes writing is a risk
until we need it.

### When to save a version

| When | Why |
| --- | --- |
| 5 minutes after the last edit, once | A natural place to come back to |
| 15 minutes after the first edit that no version has, if people are still editing | Long sessions may have no pauses |
| Before an edit that deletes 200 characters or more at once | Select all and delete, or a large cut |
| Before deleting a node, or restoring a version | As in the spikes |
| When someone asks an agent for something, and when its work lands | As in the spikes |

**An idle draft gets no more versions.** If nothing has changed since the last one, none
is saved. Steady writing in *Earnest* makes four an hour, of about 40 KB each, which is much
less than the edits themselves take.

**One file decides.** `policy.ts` holds all the times and limits, and nothing else knows
them. A new rule, such as "after 2,000 new characters", changes only that file. It answers
three questions:

| Function | It gets | Asked |
| --- | --- | --- |
| `beforeEdit` | How many characters the edit adds and deletes | Before every edit |
| `versionDue` | What happened since the last version: the times of the first and last edits, how many there were, and the characters added and deleted | Every 30 seconds, for each draft with edits that no version has |
| `foldDue` | How many edits would be applied to load the draft, at first 10,000 | After saving a version |

- These functions remember nothing, so tests can try any situation without waiting.
- **Nothing is kept in the server's memory either.** One query gets the activity of every
  draft from the edits themselves. So a server that starts again carries on where the last
  one stopped, and saves any version that was due meanwhile.
- The reason is saved with the version, so we can see which rules are useful.
- Before restoring a version or deleting a node, a version is always saved, whatever the
  policy says. Both happen in one transaction, so that nothing typed in between is lost.
- Moving or renaming a node, or changing a note, does not count as activity yet. Stage 4
  has to add that.

**Large deletions** are measured before the edit is stored. We tried this on *Earnest*: it
took under 0.2 ms for ordinary typing and about 2 ms when the longest scene was deleted. A
reconnection repeats old deletions, and they are not counted again.

An earlier rule was to save when a text shrank by 30% from its peak, which was also meant
to catch slow deletion. The 15-minute rule does that, except for words that were both
written and slowly deleted between two versions. Those are still in the edits.

**How the history looks** is for the client. With versions this often, it will need to
group them, for example by day and by person.

### Measuring

`DATABASE_URL=… node server/stats.ts` prints a report, so that we can judge these choices on real use:

| Question | What it shows | From |
| --- | --- | --- |
| Is keeping every edit affordable? | Edits and bytes for each draft, folded or not, and for each hour of writing | The tables |
| Are versions saved at the right times? | How many for each reason, how far apart, and how much each adds | The tables |
| Is it fast enough? | Times to load a draft, save an edit, save a version, and fold: the middle, the slowest 5%, and the slowest | Recorded by the server |

Most of this is already in the tables, which need no extra code to record it. The server
adds only the times, as one row an hour for each kind of work. The report never
includes anyone's words, or the names of projects.

## Import and export

```sh
node server/transfer.ts list
node server/transfer.ts import <folder> --owner <name> [--name <project name>]
node server/transfer.ts export <draft ID> <new folder> [--version <version ID>]
```

- **Import always makes a new project,** and checks it first, so one that is not valid
  leaves nothing behind.
- **Export writes one version.** By default it saves the draft as it is now as a version,
  if anything has changed. It writes only to a new or empty folder. `project.json` comes
  last, so a folder that was not finished cannot be imported by mistake.
- *Earnest* comes back byte for byte. A project with notes changes the first time, and
  after that stays the same:
  - A note keeps only the words that it was attached to, not the whole text around them as
    it once was.
  - Its slug is made again from its first words.
  - Its author is not in the files. After an import, it is the person who imported it.
- **A note whose text is gone cannot be imported,** because a draft has no place for it.
  The command prints each one, so that nothing disappears without a word.

These commands read the database directly, and do not check who is asking. They are for
us, not for authors.

## Live editing

This is ported from the spikes: an edit is stored before anyone else sees it, and "Saved"
is shown only when the database has it.

**One port.** The page, the API, live editing, and Vite's hot reload share one. We use
Hocuspocus without its own web server.

**One server at a time.** Two servers would each have their own copy of an open draft, and
people on one would not see what people on the other type. This would happen at every
deployment, when the old and new servers overlap. So:

- A server takes a lock in Postgres before it changes the tables or opens any draft, and
  holds it until it stops.
- The next one waits. Meanwhile it serves the page, and answers `/api/health` with
  `{"ready": false}`. So a hosting platform can see that it runs, and stop the old one. Do
  not make the platform wait for `ready`, or both would wait forever.
- If a server loses the lock, for example because the database restarted, it closes every
  draft and waits to get the lock back.
- If a server's computer vanishes, Postgres should give up its lock after about 30
  seconds. This is not tested.

In a test, two people typed while one server replaced another. The new one was ready 0.2
seconds after the old one was told to stop, and nothing was lost.

**Tests** kill the whole server at seven places and at random, kill the database, drop
connections, and make saves fail, all while people type. Every word is stored once, and
nobody is told "Saved" too early.

## Checking what browsers send

The spikes trusted every message. The service checks:

| What | Check | If it fails |
| --- | --- | --- |
| Connection | It comes from our own page, and the person is a member of the project | Refused |
| Size | At most 8 MB for each message | Connection closed |
| Our messages | The right fields, types, and lengths | Refused, with a reason |
| Notes | The words are valid text, and the note is attached between whole characters | Refused, with a reason |
| Text edit | It changes only texts that the draft has, and holds only plain text | Refused, with a reason |
| Characters | Only ordinary line breaks and valid Unicode | **Saved, and then corrected** |
| Names on cursors | They come from the sign-in, not the browser | Replaced |

**A refusal must never look like a lost connection.** A browser sends unsaved edits again
after a lost connection, so a refused edit would be sent forever, and nothing after it
would be saved. The server says that it was refused. The browser then stops, says so, and
offers the unsaved words to copy. Our own client should never cause this.

**Bad characters** are ones that an author cannot see and did not mean to type.
[architecture.md](architecture.md#characters) explains why each one matters:

| Character | How it could arrive | Correction |
| --- | --- | --- |
| A Windows line break, `\r\n`, or an old Mac one, `\r` | Not from our editor, which converts them. Another program could send them. | Use `\n` |
| The empty character, `\0` | Pasting | Remove it |
| Half of an emoji | Not in a text edit, which cannot hold one. Our editor has to prevent it, because the emoji is lost before it is sent. | None is possible |

Curly quotes, accents, whole emoji, tabs, and every written language are ordinary text, and
are never changed.

Logs record IDs, sizes, and times, but never anyone's words.

## People and access

- **Members** of a project can read and edit everything in it, including all drafts, and
  can use agents. **Owners** can also invite and remove people, and delete the project.
  A read-only role can be added later.
- Removing someone closes their connections at once.
- Until stage 5, the address says who someone is, as in `/live?person=Ana`, and the server
  accepts connections only from the same computer. One function answers "who is this?",
  and sign-in later replaces only that.
- Other websites cannot use the server through someone's browser, even now. It accepts
  requests only from its own page, and only under the names `localhost` and `127.0.0.1`.
  With sign-in, that becomes its public address.

**Sign-in is still open.** The [Azure hosting spike](../spikes/azure-hosting-auth/README.md)
is planned but not done. It proposes email codes through Microsoft Entra External ID. Two
things are now known that it did not assume:

- We need WebSockets and exactly one server that is always running. That rules out Static
  Web Apps with Functions, and leaves App Service or Container Apps.
- We need a hosted Postgres.

## Running it

- **Development:** `npm run dev` starts Postgres, the server, and Vite together, with the
  data in a folder that Git ignores. Postgres comes from the npm package
  `embedded-postgres`, as in the spikes.
- **Anywhere else:** the server gets the address of a Postgres database from
  `DATABASE_URL`.
- **The published package**, whether installed or run with `npx`, therefore needs a
  database too. To work by itself, it would have to bring Postgres with it: a download of
  about 126 MB, once, which takes 340 MB on disk. We can add that if people want to run
  cold-open on their own computer.

## Stages

Each stage leaves the tests passing, and can be one or two commits.

| | Build | Done when |
| --- | --- | --- |
| 1 | **Storage** (done): tables, text edits, versions, folding, restoring, the policy, and the report | No edit that was confirmed is lost, wherever the server is killed. A snapshot can be rebuilt from the edits alone. |
| 2 | **Import and export** (done) of a folder, from the command line | *Earnest* comes back out exactly as it went in |
| 3 | **Live editing** (done) on the app's own server, with `npm run dev` | The spike's tests of "Saved", reconnecting, and crashes pass. A second server waits for the first. |
| 4 | **Structural edits, deleting and restoring, and annotations** | The spike's tests pass, including the random ones |
| 5 | **Sign-in, membership, and checks on messages** | Someone who is not a member gets nothing, and made-up messages change nothing |

- A thin client, with the outline and one live editor, can start after stage 3.
- Before stage 4, decide what to do first in it, and what other plans could make
  unnecessary. One option is to log each structural edit in full, rather than only its kind
  and its node. It takes about 220 bytes, and any moment of the tree could then be
  recovered, as it can for text.
- Zip files wait until the client can upload and download them.
- The crash tests need Postgres, so `npm test` takes longer: about 20 seconds in all.

## Not covered

- Several servers, offline work, and merging drafts.
- Limits on how much each person can store or ask for.
- Backups. They need a hosted database to test with, and must be in place before anyone
  relies on this.
