import * as Y from 'yjs';
import type { Database } from './database.ts';
import { insertEdit } from './drafts.ts';
import { beforeEdit } from './policy.ts';
import type { EditSize } from './policy.ts';
import { createVersion } from './versions.ts';

/** Saving what people type. */

/**
 * Saves a text edit, and before it a version if the policy asks for one. Resolves
 * only after it is committed. `document` is the live text without this edit.
 */
export async function saveEdit(database: Database, draft: string, author: string, data: Uint8Array, document: Y.Doc): Promise<void> {
  const size = measureEdit(document, data);
  const reason = beforeEdit(size);
  if (reason) await createVersion(database, draft, null, reason);
  await database.step('save:received');
  await database.timings.time('save', () => insertEdit(database.pool, draft, author, data, size));
  await database.step('save:committed');
}

/** How many characters an edit would add to a document and delete from it. What the document already has does not count. */
export function measureEdit(document: Y.Doc, data: Uint8Array): EditSize {
  const { structs, ds } = Y.decodeUpdate(data);
  let [added, deleted] = [0, 0];
  for (const { id, length, ...struct } of structs) {
    if (!('content' in struct) || !(struct.content instanceof Y.ContentString)) continue;
    added += Math.max(0, id.clock + length - Math.max(id.clock, Y.getState(document.store, id.client)));
  }
  for (const [client, ranges] of ds.clients) {
    const items = document.store.clients.get(client);
    const known = Y.getState(document.store, client);
    for (const { clock, len } of ranges) {
      if (!items || clock >= known) continue;
      for (let index = Y.findIndexSS(items, clock); index < items.length && items[index]!.id.clock < clock + len; index++) {
        const item = items[index]!;
        if (!item.deleted) deleted += Math.min(item.id.clock + item.length, clock + len) - Math.max(item.id.clock, clock);
      }
    }
  }
  return { added, deleted };
}
