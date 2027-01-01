import { Hocuspocus } from '@hocuspocus/server';
import type { Connection, Document } from '@hocuspocus/server';
import type { WebSocket } from 'ws';
import * as Y from 'yjs';
import { encode, fromBrowser } from '../live/messages.ts';
import { isId, mayPass } from './database.ts';
import type { Database } from './database.ts';
import { loadDraft } from './drafts.ts';
import type { LiveDraft } from './drafts.ts';
import { saveEdit } from './edits.ts';
import { restoreVersion } from './versions.ts';

/** Live editing: the drafts that are open, and everyone connected to them. */

/** The y-protocols message types that beforeSync reports. */
const syncStep1 = 0;
const syncStep2 = 1;
/** Connections that do not answer for this long are closed. */
const pingEvery = 30_000;

interface Context { readonly person: string }

/** What one connection has stored. A new connection starts again. */
interface Progress {
  /** The browser's reply to our first sync message is stored, and with it every earlier edit. */
  caughtUp: boolean;
  /** A checkpoint that arrived before then. */
  waiting: number | undefined;
}

/** A draft that is open, apart from its text. */
type Open = Omit<LiveDraft, 'updates'> & { queue: Promise<unknown> };

export interface Live {
  /** Takes over a browser's connection. */
  connect(socket: WebSocket, request: Request, person: string): void;
  /** Changes a draft back to a version, for everyone. */
  restore(draft: string, version: string, person: string): Promise<void>;
  /** Closes every draft and connection. Browsers connect again by themselves. */
  stop(): Promise<void>;
}

export function openLive(database: Database): Live {
  let stopping = false;
  const open = new Map<string, Open>();
  const progress = new WeakMap<Connection, Progress>();
  const progressOf = (connection: Connection): Progress => {
    const value = progress.get(connection) ?? { caughtUp: false, waiting: undefined };
    progress.set(connection, value);
    return value;
  };
  const confirm = async (connection: Connection, edit: number) => {
    await database.step('confirm:ready');
    connection.sendStateless(encode({ type: 'stored', edit }));
    await database.step('confirm:sent');
  };
  const treeMessage = ({ tree, revision }: Open, by?: string) => encode({ type: 'tree', revision, tree, ...(by ? { by } : {}) });
  const annotationsMessage = ({ annotations, annotationRevision: revision }: Open) => encode({ type: 'annotations', revision, annotations });

  /** Brings a document in memory up to date with the database. Applying an edit twice is harmless. */
  const catchUp = async (document: Y.Doc, draft: string) => {
    const { updates, ...stored } = await loadDraft(database, draft);
    document.transact(() => updates.forEach((update) => Y.applyUpdate(document, update)));
    const state = open.get(draft);
    if (state) Object.assign(state, stored);
    else open.set(draft, { ...stored, queue: Promise.resolve() });
  };

  /**
   * Until memory matches the database, people would see something else than is saved.
   * So after a failure that may have been stored even so, this keeps trying.
   */
  const insist = async <T>(work: () => Promise<T>): Promise<T> => {
    for (;;) {
      try {
        return await work();
      } catch (error) {
        if (stopping || !mayPass(error)) throw error;
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
    }
  };

  const hocuspocus = new Hocuspocus<Context>({
    quiet: true,

    async onAuthenticate({ documentName }) {
      if (stopping || !isId(documentName)) throw new Error('No such draft.');
    },

    async onLoadDocument({ document, documentName }) {
      await catchUp(document, documentName);
      return document;
    },

    async afterUnloadDocument({ documentName }) {
      open.delete(documentName);
    },

    // Hocuspocus handles one connection's messages in order, and waits for this hook
    // before it applies an edit or shows it to anyone else. If this throws, it closes
    // the document's connection and the browser sends the edit again.
    async beforeSync({ type, payload, document, documentName, connection, context }) {
      if (type === syncStep1) return;
      // A reply to our sync message repeats all deletions, so it often holds nothing new.
      const known = type === syncStep2 && Y.snapshotContainsUpdate(Y.snapshot(document), payload);
      if (!known) await saveEdit(database, documentName, context.person, payload, document);
      if (type !== syncStep2) return;
      const state = progressOf(connection);
      state.caughtUp = true;
      if (state.waiting !== undefined) await confirm(connection, state.waiting);
      state.waiting = undefined;
    },

    // A checkpoint follows the edits it covers. Before the connection has caught up,
    // an earlier edit may have been lost with the previous connection, so it waits.
    async onStateless({ connection, payload, documentName }) {
      const message = fromBrowser(payload);
      if (message?.type === 'hello') {
        // The connection already gets new trees, so none can be missed in between.
        const state = open.get(documentName);
        if (!state) return;
        if (state.revision > message.revision) connection.sendStateless(treeMessage(state));
        if (state.annotationRevision > message.annotationRevision) connection.sendStateless(annotationsMessage(state));
      }
      if (message?.type !== 'checkpoint') return;
      const state = progressOf(connection);
      if (state.caughtUp) await confirm(connection, message.edit);
      else state.waiting = Math.max(state.waiting ?? 0, message.edit);
    },
  });

  /**
   * Runs one piece of work on a draft at a time, in the order asked, so that trees
   * are sent in the order they were made. Holds the document open, so that it cannot
   * be loaded again halfway through.
   */
  const inOrder = async <T>(draft: string, work: (document: Document, state: Open) => Promise<T>): Promise<T> => {
    const direct = await hocuspocus.openDirectConnection(draft);
    try {
      const state = open.get(draft)!;
      const result = state.queue.then(() => work(direct.document!, state));
      state.queue = result.catch(() => undefined);
      return await result;
    } finally {
      await direct.disconnect();
    }
  };

  const sockets = new Set<WebSocket>();
  return {
    connect(socket, request, person) {
      if (stopping) { socket.close(1012, 'The server is stopping.'); return; }
      const connection = hocuspocus.handleConnection(socket, request, { person });
      let answered = true;
      const ping = setInterval(() => {
        if (!answered) { socket.terminate(); return; }
        answered = false;
        socket.ping();
      }, pingEvery);
      sockets.add(socket);
      socket.on('pong', () => { answered = true; connection.touch(); });
      socket.on('message', (data: Buffer) => connection.handleMessage(new Uint8Array(data)));
      socket.on('error', () => undefined); // It closes as well.
      socket.on('close', (code, reason) => {
        clearInterval(ping);
        sockets.delete(socket);
        connection.handleClose({ code, reason: reason.toString() });
      });
    },

    restore: (draft, version, person) => inOrder(draft, async (document, state) => {
      try {
        Y.applyUpdate(document, await restoreVersion(database, draft, version, person), { source: 'local' });
      } finally {
        // Also after a failure, because it may have been stored even so.
        await insist(() => catchUp(document, draft));
        document.flush(); // Sends new text before the tree that uses it.
        document.broadcastStateless(treeMessage(state, person));
        document.broadcastStateless(annotationsMessage(state));
      }
      await database.step('restore:applied');
    }),

    async stop() {
      stopping = true;
      for (const socket of sockets) socket.close(1012, 'The server is stopping.');
      await hocuspocus.destroy();
      for (const socket of sockets) socket.terminate();
    },
  };
}
