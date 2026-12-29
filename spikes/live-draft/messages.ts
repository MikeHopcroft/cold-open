/**
 * Our own messages, sent beside the Yjs ones to confirm that edits are stored.
 * Hocuspocus's "synced" signal cannot do this; see the findings in README.md.
 *
 * A client numbers its own edits. A checkpoint asks whether everything up to an
 * edit is stored, and the server answers only once it is.
 */
export type Message =
  | { readonly type: 'checkpoint'; readonly edit: number }
  | { readonly type: 'stored'; readonly edit: number };

export function encode(message: Message): string {
  return JSON.stringify(message);
}

export function decode(text: string): Message | undefined {
  try {
    const value = JSON.parse(text) as Partial<Message> | null;
    if ((value?.type === 'checkpoint' || value?.type === 'stored') && Number.isSafeInteger(value.edit)) return value as Message;
  } catch {
    // Not one of ours.
  }
  return undefined;
}
