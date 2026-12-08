import type { Connection } from 'mysql2/promise';
import { seed } from '../semantic-operations/fixture.ts';
import { Gateway, request } from '../semantic-operations/gateway.ts';
import type { Route } from '../semantic-operations/sql.ts';
import { createDocument } from './text.ts';
import { TextStore } from './store.ts';

export const documentId = '20000000-0000-4000-8000-000000000001';
export const route: Route = { database: 'text_edits', branch: 'main' };
export const sampleText = 'Fog at the gate.\nFog at the door.\nThe bell is silent.';

export async function seedDocument(db: Connection, text = sampleText): Promise<TextStore> {
  await seed(db);
  const gateway = new Gateway(db, route);
  const initial = await gateway.open('author');
  const document = createDocument(text);
  const created = await gateway.apply(request(initial), [
    { op: 'createNode', id: documentId, kind: 'text-document' },
    { op: 'setField', field: { nodeId: documentId, key: 'text' }, value: { type: 'text', value: document.text } },
    { op: 'setField', field: { nodeId: documentId, key: 'annotations' }, value: { type: 'text', value: '[]\n' } },
  ]);
  await gateway.save(request(created.turn), 'Seed a logical text document');
  await gateway.open('author');
  return new TextStore(gateway, documentId);
}
