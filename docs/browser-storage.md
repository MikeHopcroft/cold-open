# Browser storage: LightningFS findings

**Status: investigated; fix proposed, not yet made.** The core runs in
Chromium, in a Web Worker on LightningFS 4.10.5, through the
[harness](../tests/browser/harness/worker.ts) driven by
[core.spec.ts](../tests/browser/core.spec.ts) (`npm run test:browser`).

## What works

- Reads, edits, commits, history, and status, the same as in Node.
- SHA-256 annotation versions match Node's exactly.
- The journal's injected-crash recovery: a crash after publishing completes
  on reopening; a crash before publishing leaves the old project.
- Creating folders one level at a time (LightningFS has no recursive `mkdir`).
- isomorphic-git's browser build needs Node's `Buffer` as a global; hosts
  set it from the `buffer` package before loading isomorphic-git
  ([buffer-global.ts](../tests/browser/harness/buffer-global.ts)).

## What does not: durability

LightningFS keeps its folder tree (names, inodes, sizes) in memory and saves
it to IndexedDB only after 500 ms without filesystem activity, or when
`fs.promises.flush()` is called. That method exists but is missing from the
README. File contents are written to IndexedDB at once. From its source:

| Operation | Contents | Folder tree |
| --- | --- | --- |
| `writeFile` to a new path | stored at once, new inode | saved later |
| `writeFile` over an existing file | overwritten at once, **same inode** | saved later |
| `rename`, `mkdir`, `rmdir` | none | saved later |
| `unlink` | **deleted at once** | saved later |

Closing the page abruptly therefore loses everything since the last save, and
can tear the project:

| Test | Result |
| --- | --- |
| Reload right after creating a repository and committing, without a flush | The repository is gone: `/repo` does not exist |
| Close immediately after a two-file edit (`project.json` and a text file) | Old project, consistently; the edit had returned success |
| Close 1.5 s after the same edit | New project, consistently |
| Close immediately after an edit that also removes scene I.2 | **Torn**: the old tree lists I.2's text file, whose data is gone. `readFile` returns `undefined`, the loader reads it as empty text, and the project opens with I.2's text silently empty |

The journal's write pattern (contents to a temporary file, then `rename`)
reverts cleanly, because a replaced file's old data is never deleted. A
deletion is not safe, and neither is any in-place overwrite: isomorphic-git
overwrites `.git/index` and branch refs in place when committing.

## Proposed fix

1. **An optional `flush()` in `ProjectFilesystem`**, which LightningFS
   provides and Node's filesystems need not. The journal flushes:
   - after publishing, so the journal and its blobs are saved before any file
     is deleted or replaced; a crash while applying then replays; and
   - after finishing, so an edit is durable when it returns.
   `ProjectSession.commit` flushes after committing.
2. **The loader refuses a file whose contents are missing** (`readFile`
   returning something other than bytes), instead of reading it as empty
   text, so damage is reported rather than hidden.
3. Then the deletion test, marked as an expected failure, should pass, and
   closing immediately after an edit should keep the edit.

Open questions for that commit:

- Each flush writes the whole folder tree, including every entry under
  `.git/objects`, so its cost grows with history. Measure it.
- A commit interrupted between isomorphic-git's in-place ref write and the
  flush could leave a branch pointing at objects the saved tree does not
  list. Committing in steps (write the commit object, flush, then move the
  branch) would close that window.
- Two tabs or workers share one LightningFS store through a mutex, but each
  has its own in-memory tree. The web client should keep one writer.
