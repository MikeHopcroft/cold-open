import { Server } from '@hocuspocus/server';
import type { Connection } from '@hocuspocus/server';
import * as Y from 'yjs';
import { decode, encode } from './messages.ts';
import type { EditStore } from './store.ts';

/** The y-protocols message types that beforeSync reports. */
const syncStep1 = 0;
const syncStep2 = 1;

/** What one connection has stored. A new connection starts again. */
interface Progress {
  /** The client's reply to our first sync message is stored, and with it every earlier edit. */
  caughtUp: boolean;
  /** A checkpoint that arrived before then. */
  waiting: number | undefined;
}

export interface DraftServer {
  readonly url: string;
  stop(): Promise<void>;
}

/** Serves drafts over WebSockets. The token is the author's name; there is no sign-in in this spike. */
export async function startServer(store: Pick<EditStore, 'save' | 'load'>, port = 0): Promise<DraftServer> {
  const progress = new WeakMap<Connection, Progress>();
  const progressOf = (connection: Connection): Progress => {
    let value = progress.get(connection);
    if (!value) progress.set(connection, value = { caughtUp: false, waiting: undefined });
    return value;
  };
  const confirm = (connection: Connection, edit: number) => connection.sendStateless(encode({ type: 'stored', edit }));

  const server = new Server<{ author: string }>({
    port,
    address: '127.0.0.1',
    quiet: true,

    async onAuthenticate({ token }) {
      if (!token) throw new Error('An author is required.');
      return { author: token };
    },

    async onLoadDocument({ document, documentName }) {
      const edits = await store.load(documentName);
      document.transact(() => edits.forEach((edit) => Y.applyUpdate(document, edit.data)));
      return document;
    },

    // Hocuspocus handles one connection's messages in order, and waits for this hook
    // before it applies an edit or shows it to anyone else. If this throws, it closes
    // the document's connection and the client sends the edit again.
    async beforeSync({ type, payload, document, documentName, connection, context }) {
      if (type === syncStep1) return;
      // A reply to our sync message repeats all deletions, so it often holds nothing new.
      const known = type === syncStep2 && Y.snapshotContainsUpdate(Y.snapshot(document), payload);
      if (!known) {
        Y.decodeUpdate(payload); // Throws if malformed, so that it is never stored.
        await store.save(documentName, context.author, payload);
      }
      if (type !== syncStep2) return;
      const state = progressOf(connection);
      state.caughtUp = true;
      if (state.waiting !== undefined) confirm(connection, state.waiting);
      state.waiting = undefined;
    },

    // A checkpoint follows the edits it covers. Before the connection has caught up,
    // an earlier edit may have been lost with the previous connection, so it waits.
    async onStateless({ connection, payload }) {
      const message = decode(payload);
      if (message?.type !== 'checkpoint') return;
      const state = progressOf(connection);
      if (state.caughtUp) confirm(connection, message.edit);
      else state.waiting = Math.max(state.waiting ?? 0, message.edit);
    },
  });
  await server.listen();
  return {
    url: `ws://127.0.0.1:${server.address.port}`,
    stop: async () => {
      await server.destroy();
    },
  };
}
