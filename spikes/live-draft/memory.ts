import { fork } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import * as Y from 'yjs';
import { DraftClient } from './client.ts';
import { Database } from './database.ts';
import { startServer } from './server.ts';
import { DraftStore } from './store.ts';
import { earnest, pause, until } from './test-support.ts';

/**
 * How much memory the server uses for each open draft, and how much the edits take up. The clients run in another
 * process, so that only the server is measured. Run with `npm run measure:memory`.
 */

const [, , url, prefix, first, last] = process.argv;
if (url) {
  const clients = [];
  for (let number = Number(first); number < Number(last); number++) {
    const client = new DraftClient({ url, draft: `${prefix}-${number}`, author: 'Ana' });
    await until(() => client.online && client.provider.synced, 'the draft is open', 60_000);
    clients.push(client);
  }
  process.send!('open');
} else {
  const database = await Database.create();
  const store = new DraftStore(database.url);
  await store.createTables();
  const server = await startServer(store);
  const used = async () => {
    for (let round = 0; round < 3; round++) {
      gc!();
      await pause(100);
    }
    const { heapUsed, external } = process.memoryUsage();
    return (heapUsed + external) / 1024;
  };
  const sql = new pg.Pool({ connectionString: database.url });
  const drafts = 60;
  const { tree, texts } = await earnest();
  const cases = [
    { prefix: 'new', saves: 0, characters: 0, savesInOnePlace: 1 },
    // One author at 60 words a minute, moving about once a minute, saving as often as stage 2 measured.
    { prefix: 'one-hour', saves: 6_800, characters: 3, savesInOnePlace: 113 },
    { prefix: 'scattered', saves: 10_000, characters: 10, savesInOnePlace: 5 },
  ];
  for (const { prefix, saves, characters, savesInOnePlace } of cases) {
    // One set of edits serves all the drafts.
    const document = new Y.Doc();
    document.transact(() => texts.forEach((text, id) => document.getText(id).insert(0, text)));
    const ids = [...texts.keys()];
    const updates: Uint8Array[] = [];
    document.on('update', (update: Uint8Array) => updates.push(update));
    let [text, at] = [document.getText(ids[0]!), 0];
    for (let save = 0; save < saves; save++) {
      if (save % savesInOnePlace === 0) {
        text = document.getText(ids[Math.floor(Math.random() * ids.length)]!);
        at = Math.floor(Math.random() * text.length);
      }
      document.transact(() => {
        text.insert(at, 'some words'.slice(0, characters));
        at += characters;
        // One save in ten also corrects a character.
        if (save % 10 === 0) text.delete(--at, 1);
      });
    }
    await store.createDraft(`${prefix}-log`, tree);
    const tableSize = async () => Number((await sql.query(`select pg_total_relation_size('text_edit') as size`)).rows[0].size);
    const empty = await tableSize();
    for (let from = 0; from < updates.length; from += 50) {
      await Promise.all(updates.slice(from, from + 50).map((update) => store.save(`${prefix}-log`, 'Ana', update)));
    }
    const log = await tableSize() - empty;
    const whole = Y.encodeStateAsUpdate(document);
    for (let number = 0; number < drafts; number++) {
      // Made from the same document, so that the edits fit the texts.
      await store.createDraft(`${prefix}-${number}`, tree);
      await store.save(`${prefix}-${number}`, 'Ana', whole);
    }
    const open = async (from: number, to: number) => {
      const child = fork(fileURLToPath(import.meta.url), [server.url, prefix, String(from), String(to)], { execArgv: [] });
      await once(child, 'message');
      return child;
    };
    const warm = await open(0, 10); // Things that are loaded only once should not count.
    const before = await used();
    const child = await open(10, drafts);
    const each = (await used() - before) / (drafts - 10);
    console.log(`${prefix.padEnd(10)} ${saves} saves, edit log ${(log / 1024).toFixed(0)} KB, Yjs data ${(whole.length / 1024).toFixed(0)} KB: ${each.toFixed(0)} KB of memory for each open draft`);
    for (const process of [warm, child]) { process.kill(); await once(process, 'exit'); }
    await pause(1500);
    console.log(`           after everyone leaves: ${((await used() - before) / 1024).toFixed(1)} MB more than with 10 open`);
  }
  await server.stop();
  await sql.end();
  await store.close();
  await database.remove();
  process.exit();
}
