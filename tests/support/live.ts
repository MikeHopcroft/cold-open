import assert from 'node:assert/strict';
import { createServer, connect } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';
import { once } from 'node:events';
import WebSocket from 'ws';
import { DraftConnection } from '../../live/connection.ts';
import type { Database } from '../../server/database.ts';
import { listVersions, readVersion } from '../../server/versions.ts';
import { pause, scene, storedText } from './drafts.ts';

export async function until(condition: () => boolean | Promise<boolean>, what: string, timeout = 15_000): Promise<void> {
  for (const deadline = Date.now() + timeout; !(await condition()); await pause(5)) {
    if (Date.now() > deadline) assert.fail(`Timed out waiting until ${what}.`);
  }
}

/** Words as the tests type them: a name and a number. */
export const numbered = (text: string): string[] => text.match(/[a-z]\d+/g) ?? [];

/**
 * Every word that is stored. A restore takes words out of the draft, and keeps them in
 * the version before it, perhaps before this browser hears of it.
 */
async function everStored(database: Database, draft: string): Promise<Set<string>> {
  const now = await storedText(database, draft); // First, or a restore in between would be missed by both.
  const replaced = (await listVersions(database, draft)).filter(({ reason }) => reason === 'restoring');
  const versions = await Promise.all(replaced.map(({ id }) => readVersion(database.pool, draft, id)));
  return new Set(numbered([now, ...versions.map(({ texts }) => texts.get(scene)!)].join(' ')));
}

/** A browser, as far as the server can tell. */
export class Browser {
  readonly connection: DraftConnection;
  readonly typed: string[] = [];
  /** Words that it showed when it said "Saved", and that were not stored. */
  readonly falselySaved: string[] = [];
  readonly #name: string;
  readonly #checks: Promise<void>[] = [];
  #sockets: WebSocket[] = [];

  constructor(database: Database, address: string, draft: string, name: string, saveDelay = 10) {
    this.#name = name;
    const sockets = this.#sockets;
    this.connection = new DraftConnection({
      url: `${address.replace('http', 'ws')}/live?person=${encodeURIComponent(name)}`, draft, saveDelay,
      WebSocket: class extends WebSocket {
        constructor(url: string) {
          super(url);
          sockets.push(this);
        }
      },
    });
    let saved = true;
    this.connection.subscribe(() => {
      const now = this.connection.saved;
      if (now && !saved) {
        const shown = numbered(this.text);
        this.#checks.push(everStored(database, draft).then((stored) => {
          this.falselySaved.push(...shown.filter((word) => !stored.has(word)));
        }, () => undefined)); // The database may be down. Other checks will find what is missing.
      }
      saved = now;
    });
  }

  get text(): string {
    return this.connection.text(scene).toString();
  }

  get saved(): boolean {
    return this.connection.saved;
  }

  insert(words: string, at = 0): void {
    this.connection.text(scene).insert(at, words);
  }

  /** Types a word that nobody has typed before. */
  word(): void {
    const word = `${this.#name[0]!.toLowerCase()}${this.typed.length}`;
    this.typed.push(word);
    this.insert(`${word} `);
  }

  /** Goes on typing until the result is called. */
  keepTyping(longestPause: number): () => Promise<void> {
    let stop = false;
    const typing = (async () => {
      for (; !stop; await pause(Math.random() * longestPause)) this.word();
    })();
    return async () => { stop = true; await typing; };
  }

  /** Loses the connection without a goodbye, as when a network fails. */
  drop(): void {
    this.#sockets.forEach((socket) => socket.terminate());
    this.#sockets.length = 0;
  }

  async close(): Promise<void> {
    this.connection.destroy();
    await Promise.all(this.#checks);
    assert.deepEqual(this.falselySaved, [], `${this.#name} was told that these were saved`);
  }
}

/** One address in front of whichever server is running, as a hosting platform has. */
export async function startProxy(): Promise<{ readonly url: string; to(server: string | undefined): void; close(): void }> {
  let target: number | undefined;
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    socket.on('error', () => undefined);
    if (!target) { socket.destroy(); return; }
    const onward = connect(target, '127.0.0.1');
    for (const [from, to] of [[socket, onward], [onward, socket]] as const) {
      sockets.add(from);
      from.on('error', () => to.destroy());
      from.on('close', () => { sockets.delete(from); to.destroy(); });
      from.pipe(to);
    }
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    to: (address) => { target = address ? Number(new URL(address).port) : undefined; },
    close: () => { server.close(); sockets.forEach((socket) => socket.destroy()); },
  };
}
