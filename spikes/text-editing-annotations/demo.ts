import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EditorState } from '@codemirror/state';
import { withDolt } from '../dolt-story-tree/runtime.ts';
import { Gateway, request } from '../semantic-operations/gateway.ts';
import { documentId, route, seedDocument } from './fixture.ts';
import { TextStore, textRequest } from './store.ts';
import { applyTextChanges, editorChanges, replaceMatches, searchText, undo } from './text.ts';
import type { TextDocument } from './text.ts';

const directory = await mkdtemp(join(tmpdir(), 'cold-open-text-'));
let savedDocument: TextDocument | undefined;
console.log(`Preserved stage-one text database and server log: ${directory}`);

await withDolt(directory, async (db) => {
  await db.query('CREATE DATABASE text_edits');
  await db.query('USE text_edits');
  const store = await seedDocument(db);
  const initial = await store.read();
  const annotated = await store.annotate(textRequest(initial), randomUUID(), { from: 0, to: 3 }, 'Keep the opening atmosphere');
  const view = annotated.view;
  const identity = { viewId: view.viewId, version: view.turn.version };
  const matches = searchText(identity, view.document, 'Fog');
  console.log('LITERAL SEARCH (explicitly replacing both matches)');
  console.table(matches.matches);
  const transaction = EditorState.create({ doc: view.document.text }).update({
    changes: matches.matches.map((match) => ({ from: match.from, to: match.to, insert: 'Mist' })),
  });
  const editor = applyTextChanges(view.document, editorChanges(view.document, transaction));
  const agent = replaceMatches(identity, view.document, matches, 'Mist', 2);
  assert.deepEqual(editor, agent);
  assert.equal(agent.after.annotations[0]?.range, null);
  assert.deepEqual(undo(agent.after, agent).after, view.document);
  const edited = await store.replaceAll(textRequest(view), matches, 'Mist', 2);
  assert.deepEqual(edited.view.document, agent.after);
  console.log('BEFORE\n' + view.document.text);
  console.log('AFTER\n' + edited.view.document.text);
  console.log('ANCHOR OUTCOME: detached; original quote and full seen text retained');
  console.dir(edited.view.document.annotations, { depth: null });
  const restored = await store.undo(textRequest(edited.view), edited.receipt);
  assert.deepEqual(restored.view.document, view.document);
  console.log('UNDO: text and annotation attachment restored with a fresh state version');
  const finalEdit = await store.replaceAll(textRequest(restored.view), await store.search('Fog'), 'Mist', 2);
  savedDocument = finalEdit.view.document;
  const saved = await new Gateway(db, route).save(request(finalEdit.view.turn), 'Edit logical text and preserve anchor evidence');
  console.log(`Saved revision: ${saved.head}`);
});

await withDolt(directory, async (db) => {
  await db.query('USE text_edits');
  const reloaded = await new TextStore(new Gateway(db, route), documentId).read();
  assert.deepEqual(reloaded.document, savedDocument);
  assert.equal(reloaded.turn.status, 'saved');
  console.log('All assertions passed: editor/agent equivalence, conservative anchors, local undo, atomic persistence, and restart.');
});
