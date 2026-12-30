import { HocuspocusProvider, HocuspocusProviderWebsocket, WebSocketStatus } from '@hocuspocus/provider';
import WebSocket from 'ws';
import * as Y from 'yjs';
import { anchorAt, locate } from './anchors.ts';
import type { Anchor, Range } from './anchors.ts';
import { view } from './annotations.ts';
import type { Annotation, AnnotationChange, AnnotationView } from './annotations.ts';
import { decode, encode } from './messages.ts';
import type { Message } from './messages.ts';
import type { Tree } from './store.ts';
import type { Change, Outcome, Request } from './structure.ts';

export interface ClientOptions {
  readonly url: string;
  readonly draft: string;
  readonly author: string;
  /** Edits made within this many milliseconds are saved together. */
  readonly saveDelay?: number;
  readonly onSaved?: () => void;
  readonly onTree?: (tree: Tree, revision: number) => void;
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
  #tree: Tree | undefined;
  #revision = 0;
  #annotations: readonly Annotation[] = [];
  #annotationRevision = 0;
  /** Requests that have been sent but not answered, by ID. */
  readonly #waiting = new Map<string, { readonly message: Message; readonly resolve: (outcome: Outcome) => void }>();
  #changing = false;
  readonly #undo = new Map<string, Y.UndoManager>();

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
      onAuthenticated: () => {
        this.#checkpoint();
        this.#send({ type: 'hello', revision: this.#revision, annotationRevision: this.#annotationRevision });
        // The first attempts may have been lost, or done without our hearing of it.
        for (const { message } of this.#waiting.values()) this.#send(message);
      },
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

  /** The latest tree, or undefined until the first one arrives. */
  get tree(): Tree | undefined {
    return this.#tree;
  }

  /** False while structural edits are not possible. A connection that has just died may not be noticed yet. */
  get online(): boolean {
    return this.#tree !== undefined && this.provider.isAuthenticated && this.#socket.status === WebSocketStatus.Connected;
  }

  get revision(): number {
    return this.#revision;
  }

  /**
   * Asks for a structural edit, and resolves when the server has made or refused it.
   * One at a time, and only while connected: a move planned against an old tree may
   * no longer make sense.
   */
  async change(change: Change): Promise<Outcome> {
    if (this.#changing) throw new Error('Another change is waiting for the server.');
    if (!this.online) throw new Error('Not connected.');
    const request: Request = { id: crypto.randomUUID(), seen: this.#revision, change };
    this.#changing = true;
    try {
      return await this.#ask(request.id, { type: 'request', request });
    } finally {
      this.#changing = false;
    }
  }

  /** Where every annotation is now, as everyone sees it. */
  get annotations(): AnnotationView[] {
    return this.#annotations.map((annotation) => view(this.document, annotation));
  }

  /** Adds a note to part of a text. Resolves with the note's ID in `node`. */
  annotate(text: string, range: Range, note: string): Promise<Outcome> {
    return this.changeAnnotation({ op: 'annotate', id: crypto.randomUUID(), anchor: anchorAt(this.document, text, range), note });
  }

  /** Annotations do not depend on the tree, so these need not wait for each other or for a connection. */
  changeAnnotation(change: AnnotationChange): Promise<Outcome> {
    const request = crypto.randomUUID();
    return this.#ask(request, { type: 'annotation', request, change });
  }

  /**
   * Undoes this author's last edits to a text. Undoing a deletion makes new
   * characters, which nobody else can connect to the old ones, so this also attaches
   * the annotations that the deletion had cut short or detached.
   */
  undo(text: string): void {
    const manager = this.#undo.get(text);
    if (!manager?.undo()) return;
    const anchors: Record<string, Anchor> = {};
    for (const annotation of this.#annotations) {
      if (annotation.text !== text) continue;
      const [seen, before] = [locate(this.document, annotation), locate(this.document, annotation, true)];
      if (before && (before.from !== seen?.from || before.to !== seen.to)) {
        anchors[annotation.id] = anchorAt(this.document, text, before);
      }
    }
    if (Object.keys(anchors).length) void this.changeAnnotation({ op: 'attach', anchors });
  }

  /** Sends the edits so far and then a request, and again after each reconnection until it is answered. */
  #ask(id: string, message: Message): Promise<Outcome> {
    return new Promise((resolve) => {
      this.#waiting.set(id, { message, resolve });
      this.provider.flushPendingUpdates();
      this.#send(message);
    });
  }

  text(id: string): Y.Text {
    const text = this.document.getText(id);
    if (!this.#undo.has(id)) this.#undo.set(id, new Y.UndoManager(text));
    return text;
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
    this.#send({ type: 'checkpoint', edit: this.#lastEdit });
  }

  #send(message: Message): void {
    this.provider.sendStateless(encode(message));
  }

  #receive(payload: string): void {
    const message = decode(payload);
    if (message?.type === 'tree' && message.revision > this.#revision) {
      this.#tree = message.tree;
      this.#revision = message.revision;
      this.#options.onTree?.(message.tree, message.revision);
    }
    if (message?.type === 'annotations' && message.revision > this.#annotationRevision) {
      this.#annotations = message.annotations;
      this.#annotationRevision = message.revision;
    }
    if (message?.type === 'reply') {
      this.#waiting.get(message.request)?.resolve(message.outcome);
      this.#waiting.delete(message.request);
    }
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
