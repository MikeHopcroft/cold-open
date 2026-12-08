import assert from 'node:assert/strict';
import type { Transaction } from '@codemirror/state';
import { canonicalJson } from '../hydrate-immer-persist/model.ts';
import { request } from '../semantic-operations/gateway.ts';
import type { Gateway, Request, Turn } from '../semantic-operations/gateway.ts';
import { EditError } from '../semantic-operations/sql.ts';
import {
  annotate, applyTextChanges, editorChanges, replaceMatch, replaceMatches, resolve, searchText,
  undo, validateDocument,
} from './text.ts';
import type { Match, Range, Receipt, SearchResult, TextChange, TextDocument } from './text.ts';

export interface View {
  readonly viewId: string;
  readonly turn: Turn;
  readonly document: TextDocument;
}

export interface TextRequest {
  readonly viewId: string;
  readonly turn: Request;
}

export function textRequest(view: View, actor = view.turn.owner): TextRequest {
  return { viewId: view.viewId, turn: request(view.turn, actor) };
}

export class TextStore {
  readonly #gateway: Gateway;
  readonly #documentId: string;

  constructor(gateway: Gateway, documentId: string) {
    this.#gateway = gateway;
    this.#documentId = documentId;
  }

  async read(): Promise<View> {
    const snapshot = await this.#gateway.inspect();
    assert(snapshot.turn, 'Open a turn before accessing the document.');
    const node = snapshot.state.nodes[this.#documentId];
    assert.equal(node?.kind, 'text-document', 'Expected the stage-one document node.');
    const text = node.fields.text;
    const annotations = node.fields.annotations;
    assert(text?.type === 'text' && annotations?.type === 'text', 'Document fields are missing or incorrectly typed.');
    const parsed: unknown = JSON.parse(annotations.value);
    const document = { text: text.value, annotations: parsed };
    validateDocument(document);
    return { viewId: this.#documentId, turn: snapshot.turn, document };
  }

  async #mutate(expected: TextRequest, change: (view: View) => Receipt): Promise<{ view: View; receipt: Receipt }> {
    assert.equal(expected.viewId, this.#documentId, 'Request targets a different text view.');
    const current = await this.read();
    if (expected.turn.database !== current.turn.database || expected.turn.branch !== current.turn.branch) {
      throw new EditError('branch', 'Text request targets a different database or branch.');
    }
    if (expected.turn.turnId !== current.turn.turnId) throw new EditError('turn', 'Text request targets an old turn.');
    if (expected.turn.version !== current.turn.version) throw new EditError('stale', 'Text view changed; resynchronize before editing.');
    const receipt = change(current);
    const result = await this.#gateway.apply(expected.turn, [
      { op: 'setField', field: { nodeId: this.#documentId, key: 'text' }, value: { type: 'text', value: receipt.after.text } },
      {
        op: 'setField', field: { nodeId: this.#documentId, key: 'annotations' },
        value: { type: 'text', value: canonicalJson(receipt.after.annotations) },
      },
    ]);
    return { view: { viewId: this.#documentId, turn: result.turn, document: receipt.after }, receipt };
  }

  async apply(expected: TextRequest, changes: readonly TextChange[]) {
    return this.#mutate(expected, (view) => applyTextChanges(view.document, changes));
  }

  async applyEditor(expected: TextRequest, transaction: Transaction) {
    return this.#mutate(expected, (view) => applyTextChanges(view.document, editorChanges(view.document, transaction)));
  }

  async annotate(expected: TextRequest, id: string, anchor: Range, body: string) {
    return this.#mutate(expected, (view) => annotate(view.document, view.turn.version, id, anchor, body));
  }

  async resolve(expected: TextRequest, id: string, resolved: boolean) {
    return this.#mutate(expected, (view) => resolve(view.document, id, resolved));
  }

  async search(query: string, limit = 20): Promise<SearchResult> {
    const view = await this.read();
    return searchText({ viewId: view.viewId, version: view.turn.version }, view.document, query, limit);
  }

  async replaceMatch(expected: TextRequest, match: Match, replacement: string) {
    return this.#mutate(expected, (view) => replaceMatch(
      { viewId: view.viewId, version: view.turn.version }, view.document, match, replacement,
    ));
  }

  async replaceAll(expected: TextRequest, result: SearchResult, replacement: string, expectedCount: number) {
    return this.#mutate(expected, (view) => replaceMatches(
      { viewId: view.viewId, version: view.turn.version }, view.document, result, replacement, expectedCount,
    ));
  }

  async undo(expected: TextRequest, receipt: Receipt) {
    return this.#mutate(expected, (view) => undo(view.document, receipt));
  }
}
