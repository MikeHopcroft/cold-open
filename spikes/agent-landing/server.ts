import { Server } from '@hocuspocus/server';
import type { Connection, Document } from '@hocuspocus/server';
import * as Y from 'yjs';
import { decode, encode } from './messages.ts';
import type { Message } from './messages.ts';
import { locate } from './anchors.ts';
import type { Annotation, AnnotationChange } from './annotations.ts';
import type { ChoiceRequest, DraftStore, Landing, LandRequest, LandResult, UndoRequest } from './store.ts';
import { mayPass } from './store.ts';
import { decide } from './structure.ts';
import type { DeletedItem, Outcome, Request } from './structure.ts';
import type { Tree } from './tree.ts';

/** The y-protocols message types that beforeSync reports. */
const syncStep1 = 0;
const syncStep2 = 1;

/** What one connection has stored. A new connection starts again. */
interface Progress {
  /** The client's reply to our first sync message is stored, and with it every earlier edit. */
  caughtUp: boolean;
  /** A checkpoint that arrived before then. */
  waiting: number | undefined;
  /** Resolves once those edits are also in memory. */
  readonly ready: Promise<void>;
  readonly setReady: () => void;
}

/** A draft that is open on this server. */
interface Live {
  tree: Tree;
  revision: number;
  annotations: readonly Annotation[];
  annotationRevision: number;
  deleted: readonly DeletedItem[];
  /** Who last typed in each text, and when. */
  readonly recent: Map<string, { readonly by: string; readonly at: number }>;
  queue: Promise<unknown>;
}

/** Someone who typed this recently, in milliseconds, is asked about before their scene is deleted. */
const typingTime = 10_000;

export interface DraftServer {
  readonly url: string;
  /** Changes the live draft back to a version, for everyone connected. */
  restore(draft: string, version: string, author: string): Promise<void>;
  /** Merges an agent's work into the live draft, for everyone connected. */
  land(draft: string, request: LandRequest): Promise<Landing>;
  /** Undoes a landing for everyone, or brings it back. */
  undo(draft: string, request: UndoRequest): Promise<Landing>;
  /** Uses the words that a landing or an undo left out because of a conflict. */
  choose(draft: string, request: ChoiceRequest): Promise<Landing>;
  /** Sends a message to everyone in a draft. */
  broadcast(draft: string, message: Message): void;
  stop(): Promise<void>;
}

export interface ServerOptions {
  readonly port?: number;
  /** What else to tell someone who has just connected. */
  readonly greet?: (draft: string) => Message;
  /** Test hook; see StoreOptions. */
  readonly afterStep?: (step: string) => void | Promise<void>;
}

/** Serves drafts over WebSockets. The token is the author's name; there is no sign-in in this spike. */
export async function startServer(
  store: Pick<DraftStore, 'save' | 'load' | 'restore' | 'changeTree' | 'changeAnnotation' | 'land' | 'undo' | 'choose'>,
  { port = 0, afterStep, greet }: ServerOptions = {},
): Promise<DraftServer> {
  let stopping = false;
  const progress = new WeakMap<Connection, Progress>();
  const progressOf = (connection: Connection): Progress => {
    let value = progress.get(connection);
    if (!value) {
      const { promise, resolve } = Promise.withResolvers<void>();
      progress.set(connection, value = { caughtUp: false, waiting: undefined, ready: promise, setReady: resolve });
    }
    return value;
  };
  const confirm = async (connection: Connection, edit: number) => {
    await afterStep?.('confirm:ready');
    connection.sendStateless(encode({ type: 'stored', edit }));
    await afterStep?.('confirm:sent');
  };

  const live = new Map<string, Live>();
  /** Brings a document in memory up to date with the store. Applying an edit twice is harmless. */
  const catchUp = async (document: Y.Doc, draft: string) => {
    const { updates, ...stored } = await store.load(draft);
    document.transact(() => updates.forEach((update) => Y.applyUpdate(document, update)));
    const state = live.get(draft);
    if (state) Object.assign(state, stored);
    else live.set(draft, { ...stored, recent: new Map(), queue: Promise.resolve() });
  };
  /**
   * Until memory matches the store, authors would see something else than is saved.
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
  const treeMessage = ({ tree, revision, deleted }: Live, by?: string, op?: string) =>
    encode({ type: 'tree', revision, tree, deleted, ...(by ? { by } : {}), ...(op ? { op } : {}) });

  const annotationsMessage = ({ annotations, annotationRevision: revision }: Live) => encode({ type: 'annotations', revision, annotations });

  /**
   * Runs one piece of work on a draft at a time, in the order asked, so that trees
   * are sent in the order they were made. Holds the document open, so that it cannot
   * be loaded again halfway through.
   */
  const inOrder = async <T>(draft: string, work: (document: Document, state: Live) => Promise<T>): Promise<T> => {
    const direct = await server.hocuspocus.openDirectConnection(draft);
    const state = live.get(draft)!;
    const result = state.queue.then(() => work(direct.document!, state));
    state.queue = result.catch(() => undefined);
    try {
      return await result;
    } finally {
      await direct.disconnect();
    }
  };

  const changeTree = (draft: string, author: string, request: Request) => inOrder(draft, async (document, state): Promise<Outcome> => {
    const typing = (texts: ReadonlySet<string>) => [...state.recent].find(([text, { by, at }]) =>
      texts.has(text) && by !== author && Date.now() - at < typingTime)?.[1].by;
    let attempts = 0;
    // Trying again is safe, because a request that was stored is not done twice.
    const { outcome, changed } = await insist(() => {
      attempts++;
      return store.changeTree(draft, author, request, (situation) => decide(request.change, { ...situation, typing }));
    });
    const before = state.revision;
    if (changed) {
      if (changed.text) Y.applyUpdate(document, changed.text, { source: 'local' });
      Object.assign(state, { tree: changed.tree, revision: changed.revision, deleted: changed.deleted });
    } else if (attempts > 1) {
      await insist(() => catchUp(document, draft));
    }
    await afterStep?.('change:applied');
    if (state.revision > before) {
      document.flush(); // Sends new texts before the tree that uses them.
      document.broadcastStateless(treeMessage(state, author, request.change.op));
    }
    await afterStep?.('change:sent');
    return outcome;
  });

  const changeAnnotation = (draft: string, author: string, change: AnnotationChange) => inOrder(draft, async (document, state): Promise<Outcome> => {
    const refuse = (message: string): Outcome => ({ done: false, refusal: { reason: 'invalid', message } });
    let quote = '';
    if (change.op === 'annotate') {
      const range = locate(document, change.anchor);
      if (!range) return refuse('The words this was attached to are gone.');
      quote = document.getText(change.anchor.text).toString().slice(range.from, range.to);
    }
    let attempts = 0;
    const result = await insist(() => {
      attempts++;
      return store.changeAnnotation(draft, author, change, quote);
    });
    if (!result) return refuse('That note no longer exists.');
    const { text, ...annotations } = result;
    if (text) Y.applyUpdate(document, text, { source: 'local' });
    // An earlier attempt may have stored the note's text without our hearing of it.
    if (attempts > 1) await insist(() => catchUp(document, draft));
    Object.assign(state, annotations);
    document.flush();
    document.broadcastStateless(annotationsMessage(state));
    return { done: true, revision: state.annotationRevision, node: 'id' in change ? change.id : '' };
  });

  const landLive = (draft: string, author: string, op: string, work: () => Promise<LandResult>) => inOrder(draft, async (document, state) => {
    let attempts = 0;
    const { landing, changed } = await insist(() => {
      attempts++;
      return work();
    });
    if (changed) {
      const { text, ...rest } = changed;
      Y.applyUpdate(document, text, { source: 'local' });
      Object.assign(state, rest);
    } else if (attempts > 1) {
      await insist(() => catchUp(document, draft)); // An earlier attempt may have been stored.
    }
    await afterStep?.('land:applied');
    if (changed || attempts > 1) {
      document.flush();
      document.broadcastStateless(treeMessage(state, author, op));
      document.broadcastStateless(annotationsMessage(state));
    }
    await afterStep?.('land:sent');
    return landing;
  });

  const server = new Server<{ author: string }>({
    port,
    address: '127.0.0.1',
    quiet: true,
    stopOnSignals: false, // It would end the process before the caller could tidy up.

    async onAuthenticate({ token }) {
      if (!token) throw new Error('An author is required.');
      return { author: token };
    },

    async onLoadDocument({ document, documentName }) {
      await catchUp(document, documentName);
      document.on('afterTransaction', ({ origin, changed }: Y.Transaction) => {
        const by = (origin as { connection?: Connection<{ author: string }> } | null)?.connection?.context.author;
        if (!by) return;
        for (const [text, value] of document.share) {
          if (changed.has(value)) live.get(documentName)!.recent.set(text, { by, at: Date.now() });
        }
      });
      return document;
    },

    async afterUnloadDocument({ documentName }) {
      live.delete(documentName);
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
      setImmediate(state.setReady); // Hocuspocus applies the edit as soon as this hook returns.
      if (state.waiting !== undefined) await confirm(connection, state.waiting);
      state.waiting = undefined;
    },

    // A checkpoint follows the edits it covers. Before the connection has caught up,
    // an earlier edit may have been lost with the previous connection, so it waits.
    async onStateless({ connection, payload, documentName }) {
      const message = decode(payload);
      if (message?.type === 'hello') {
        if (greet) connection.sendStateless(encode(greet(documentName)));
        // The connection already gets new trees, so none can be missed in between.
        await inOrder(documentName, async (_document, tree) => {
          if (tree.revision > message.revision) connection.sendStateless(treeMessage(tree));
          if (tree.annotationRevision > message.annotationRevision) connection.sendStateless(annotationsMessage(tree));
        });
      }
      if (message?.type === 'request' || message?.type === 'annotation') {
        const { author } = connection.context;
        try {
          // A note may be on words that the client is still sending again after a reconnection.
          if (message.type === 'annotation') await progressOf(connection).ready;
          const [request, outcome] = message.type === 'request'
            ? [message.request.id, await changeTree(documentName, author, message.request)]
            : [message.request, await changeAnnotation(documentName, author, message.change)];
          connection.sendStateless(encode({ type: 'reply', request, outcome }));
        } catch (error) {
          // Only while stopping. The client asks again when it reconnects.
          if (!stopping) throw error;
        }
      }
      if (message?.type !== 'checkpoint') return;
      const state = progressOf(connection);
      if (state.caughtUp) await confirm(connection, message.edit);
      else state.waiting = Math.max(state.waiting ?? 0, message.edit);
    },
  });
  await server.listen();
  return {
    url: `ws://127.0.0.1:${server.address.port}`,
    restore: (draft, version, author) => inOrder(draft, async (document, state) => {
      try {
        Y.applyUpdate(document, await store.restore(draft, version, author), { source: 'local' });
      } finally {
        // Also after a failure, because it may have been stored even so.
        await insist(() => catchUp(document, draft));
        document.flush();
        document.broadcastStateless(treeMessage(state, author, 'version'));
        document.broadcastStateless(annotationsMessage(state));
      }
      await afterStep?.('restore:applied');
    }),
    land: (draft, request) => landLive(draft, request.author, 'land', () => store.land(draft, request)),
    undo: (draft, request) => landLive(draft, request.author, request.redo ? 'redo' : 'undo', () => store.undo(draft, request)),
    choose: (draft, request) => landLive(draft, request.author, 'choose', () => store.choose(draft, request)),
    broadcast: (draft, message) => server.hocuspocus.documents.get(draft)?.broadcastStateless(encode(message)),
    stop: async () => {
      stopping = true;
      await server.destroy();
    },
  };
}
