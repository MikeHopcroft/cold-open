import { HocuspocusProvider, HocuspocusProviderWebsocket, WebSocketStatus } from '@hocuspocus/provider';
import * as Y from 'yjs';
import type { Tree } from '../core/merge.ts';
import type { Annotation } from './anchors.ts';
import { encode, fromServer } from './messages.ts';
import type { FromBrowser } from './messages.ts';

/**
 * One browser's live copy of a draft. It reconnects by itself, and sends again
 * whatever the server may not have stored.
 */

export interface ConnectionOptions {
  /** The server's address for live editing, which says who this is. */
  readonly url: string;
  readonly draft: string;
  /** Edits made within this many milliseconds are saved together. */
  readonly saveDelay?: number;
  /** For Node, or for tests. Browsers have their own. */
  readonly WebSocket?: unknown;
}

const firstRetry = 100;
const longestRetry = 5000;

export class DraftConnection {
  readonly document = new Y.Doc();
  /** For what the editor needs from it: everyone's cursors. */
  readonly provider: HocuspocusProvider;
  readonly #socket: HocuspocusProviderWebsocket;
  #lastEdit = 0;
  #storedEdit = 0;
  /** When each edit that is not stored yet was made, oldest first. */
  #unsaved: { readonly edit: number; readonly at: number }[] = [];
  #saveTimer: ReturnType<typeof setTimeout> | undefined;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #retryDelay = firstRetry;
  #tree: Tree | undefined;
  #revision = 0;
  #annotations: readonly Annotation[] = [];
  #annotationRevision = 0;
  readonly #listeners = new Set<() => void>();

  constructor({ url, draft, saveDelay = 300, WebSocket }: ConnectionOptions) {
    this.#socket = new HocuspocusProviderWebsocket({
      // With a delay below minDelay, it never connects and says nothing, so set both.
      url, delay: firstRetry, minDelay: firstRetry, maxDelay: longestRetry,
      ...(WebSocket ? { WebSocketPolyfill: WebSocket } : {}),
    });
    this.provider = new HocuspocusProvider({
      websocketProvider: this.#socket,
      name: draft,
      document: this.document,
      token: 'none', // The address says who this is, but Hocuspocus wants something here.
      // Batches edits until #checkpoint sends them; its own timer is only a fallback.
      flushDelay: saveDelay * 20,
      onStateless: ({ payload }) => this.#receive(payload),
      onAuthenticated: () => {
        this.#checkpoint();
        this.#send({ type: 'hello', revision: this.#revision, annotationRevision: this.#annotationRevision });
        this.#notify();
      },
      onOpen: () => clearTimeout(this.#retryTimer),
      onClose: () => { this.#retry(); this.#notify(); },
      onAuthenticationFailed: () => this.#retry(),
    });
    this.document.on('update', (_update: Uint8Array, origin: unknown) => {
      if (origin === this.provider) return;
      this.#unsaved.push({ edit: ++this.#lastEdit, at: Date.now() });
      this.#notify();
      this.#sendSoon(saveDelay);
    });
    // Cursor moves wait in the same batch, so without this they would be sent only with an edit.
    this.provider.awareness?.on('update', (_change: unknown, origin: unknown) => {
      if (origin === 'local') this.#sendSoon(saveDelay);
    });
    this.provider.attach();
  }

  /** Whether every edit made here is stored. */
  get saved(): boolean {
    return this.#storedEdit === this.#lastEdit;
  }

  /** When the oldest edit that is not stored yet was made. */
  get unsavedSince(): number | undefined {
    return this.#unsaved[0]?.at;
  }

  /** The latest tree, or undefined until the first one arrives. */
  get tree(): Tree | undefined {
    return this.#tree;
  }

  get revision(): number {
    return this.#revision;
  }

  get annotations(): readonly Annotation[] {
    return this.#annotations;
  }

  /** A connection that has just died may not be noticed yet. */
  get online(): boolean {
    return this.#tree !== undefined && this.provider.isAuthenticated && this.#socket.status === WebSocketStatus.Connected;
  }

  text(id: string): Y.Text {
    return this.document.getText(id);
  }

  /** Calls back after any change except to text, which can be observed itself. Returns a function that stops it. */
  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  destroy(): void {
    clearTimeout(this.#saveTimer);
    clearTimeout(this.#retryTimer);
    this.#listeners.clear();
    this.provider.destroy();
    this.#socket.destroy();
    this.document.destroy();
  }

  #notify(): void {
    for (const listener of this.#listeners) listener();
  }

  #sendSoon(delay: number): void {
    this.#saveTimer ??= setTimeout(() => {
      this.#saveTimer = undefined;
      this.#checkpoint();
    }, delay);
  }

  /** Sends waiting edits and cursor moves, and then asks whether the edits are stored. The order matters. */
  #checkpoint(): void {
    this.provider.flushPendingUpdates();
    if (!this.saved) this.#send({ type: 'checkpoint', edit: this.#lastEdit });
  }

  #send(message: FromBrowser): void {
    this.provider.sendStateless(encode(message));
  }

  #receive(payload: string): void {
    const message = fromServer(payload);
    if (message?.type === 'tree' && message.revision > this.#revision) {
      this.#tree = message.tree;
      this.#revision = message.revision;
      this.#notify();
    }
    if (message?.type === 'annotations' && message.revision > this.#annotationRevision) {
      this.#annotations = message.annotations;
      this.#annotationRevision = message.revision;
      this.#notify();
    }
    if (message?.type === 'stored') {
      this.#retryDelay = firstRetry;
      if (message.edit <= this.#storedEdit) return;
      this.#storedEdit = message.edit;
      this.#unsaved = this.#unsaved.filter(({ edit }) => edit > message.edit);
      this.#notify();
    }
  }

  /**
   * After a failed save or load, the server closes this document's connection but
   * not the socket, and Hocuspocus does not try again. If the socket itself closed,
   * it reconnects by itself, and authenticate() does nothing until then.
   */
  #retry(): void {
    if (this.#socket.status !== WebSocketStatus.Connected) return;
    clearTimeout(this.#retryTimer);
    this.#retryTimer = setTimeout(() => void this.provider.authenticate(), this.#retryDelay);
    this.#retryDelay = Math.min(this.#retryDelay * 2, longestRetry);
  }
}
