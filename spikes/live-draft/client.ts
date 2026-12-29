import { HocuspocusProvider, HocuspocusProviderWebsocket, WebSocketStatus } from '@hocuspocus/provider';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { decode, encode } from './messages.ts';

export interface ClientOptions {
  readonly url: string;
  readonly draft: string;
  readonly author: string;
  /** Edits made within this many milliseconds are saved together. */
  readonly saveDelay?: number;
  readonly onSaved?: () => void;
}

const firstRetry = 100;
const longestRetry = 5000;

/** One author's live copy of a draft. `saved` is true only when every local edit is stored. */
export class DraftClient {
  readonly document = new Y.Doc();
  readonly provider: HocuspocusProvider;
  readonly #socket: HocuspocusProviderWebsocket;
  readonly #options: ClientOptions;
  #lastEdit = 0;
  #storedEdit = 0;
  #saveTimer: NodeJS.Timeout | undefined;
  #retryTimer: NodeJS.Timeout | undefined;
  #retryDelay = firstRetry;
  #raw: WebSocket | undefined;

  constructor(options: ClientOptions) {
    this.#options = options;
    const saveDelay = options.saveDelay ?? 50;
    const keep = (socket: WebSocket) => { this.#raw = socket; };
    this.#socket = new HocuspocusProviderWebsocket({
      url: options.url,
      delay: firstRetry,
      minDelay: firstRetry,
      maxDelay: longestRetry,
      WebSocketPolyfill: class extends WebSocket {
        constructor(url: string) {
          super(url);
          keep(this);
        }
      },
    });
    this.provider = new HocuspocusProvider({
      websocketProvider: this.#socket,
      name: options.draft,
      document: this.document,
      token: options.author,
      // Batches edits until #checkpoint sends them; its own timer is only a fallback.
      flushDelay: saveDelay * 20,
      onStateless: ({ payload }) => this.#receive(payload),
      onAuthenticated: () => this.#checkpoint(),
      onOpen: () => clearTimeout(this.#retryTimer),
      onClose: () => this.#retry(),
      onAuthenticationFailed: () => this.#retry(),
    });
    this.document.on('update', (_update: Uint8Array, origin: unknown) => {
      if (origin === this.provider) return;
      this.#lastEdit++;
      this.#saveTimer ??= setTimeout(() => {
        this.#saveTimer = undefined;
        this.#checkpoint();
      }, saveDelay);
    });
    this.provider.attach();
  }

  get saved(): boolean {
    return this.#storedEdit === this.#lastEdit;
  }

  text(id: string): Y.Text {
    return this.document.getText(id);
  }

  /** Drops the connection without a goodbye, as a lost network would. It then reconnects by itself. */
  dropConnection(): void {
    this.#raw?.terminate();
  }

  disconnect(): void {
    this.#socket.disconnect();
  }

  connect(): void {
    void this.#socket.connect();
  }

  destroy(): void {
    clearTimeout(this.#saveTimer);
    clearTimeout(this.#retryTimer);
    this.provider.destroy();
    this.#socket.destroy();
    this.document.destroy();
  }

  /** Sends waiting edits, and then asks whether they are stored. The order matters. */
  #checkpoint(): void {
    if (this.saved) return;
    this.provider.flushPendingUpdates();
    this.provider.sendStateless(encode({ type: 'checkpoint', edit: this.#lastEdit }));
  }

  #receive(payload: string): void {
    const message = decode(payload);
    if (message?.type !== 'stored') return;
    this.#retryDelay = firstRetry;
    if (message.edit <= this.#storedEdit) return;
    this.#storedEdit = message.edit;
    if (this.saved) this.#options.onSaved?.();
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
