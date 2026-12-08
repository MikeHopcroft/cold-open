import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { EditorState } from '@codemirror/state';
import { createConnection } from 'mysql2/promise';
import type { Connection, RowDataPacket } from 'mysql2/promise';
import { withDolt } from '../dolt-story-tree/runtime.ts';
import { Gateway, request } from '../semantic-operations/gateway.ts';
import { EditError } from '../semantic-operations/sql.ts';
import { documentId, route, sampleText, seedDocument } from './fixture.ts';
import { TextStore, textRequest } from './store.ts';
import type { View } from './store.ts';
import type { Receipt } from './text.ts';

interface Fixture {
  db: Connection;
  store: TextStore;
  peer: () => Promise<TextStore>;
}

async function withDocument(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'cold-open-text-test-'));
  try {
    await withDolt(directory, async (db) => {
      await db.query('CREATE DATABASE text_edits');
      await db.query('USE text_edits');
      const store = await seedDocument(db);
      const [ports] = await db.query<(RowDataPacket & { port: number })[]>('SELECT @@port AS port');
      assert(ports[0]);
      const port = ports[0].port;
      const connections: Connection[] = [];
      const peer = async () => {
        const connection = await createConnection({
          host: '127.0.0.1', port, user: 'root', password: '',
          database: 'text_edits/main', connectTimeout: 3_000,
        });
        connections.push(connection);
        return new TextStore(new Gateway(connection, route), documentId);
      };
      try {
        await run({ db, store, peer });
      } finally {
        for (const connection of connections) connection.destroy();
      }
    });
  } finally {
    await rm(directory, { recursive: true });
  }
}

const isStale = (error: unknown) => error instanceof EditError && error.code === 'stale';

test('persisted range editing, source evidence, resolution, and undo survive reload with fresh versions', async () => {
  await withDocument(async ({ store }) => {
    const initial = await store.read();
    const id = randomUUID();
    const annotated = await store.annotate(textRequest(initial), id, { from: 0, to: 3 }, 'The first fog');
    const resolved = await store.resolve(textRequest(annotated.view), id, true);
    const edit = await store.apply(textRequest(resolved.view), [{ from: 0, to: 3, insert: 'Mist' }]);
    assert.equal(edit.view.document.annotations[0]?.range, null);
    assert.equal(edit.view.document.annotations[0]?.resolved, true);
    assert.equal(edit.view.document.annotations[0]?.source.text, sampleText);
    assert.deepEqual(await store.read(), edit.view);
    const reverted = await store.undo(textRequest(edit.view), edit.receipt);
    assert.deepEqual(reverted.view.document, resolved.view.document);
    assert.notEqual(reverted.view.turn.version, resolved.view.turn.version, 'Undo must not resurrect an old concurrency token.');
    assert.deepEqual(await store.read(), reverted.view);
    await assert.rejects(store.apply(textRequest(initial), [{ from: 0, to: 0, insert: 'stale' }]), isStale);
  });
});

test('headless editor and agent replacement persist identical document and anchor results', async () => {
  let editorDocument: View['document'] | undefined;
  let agentDocument: View['document'] | undefined;
  const annotationId = randomUUID();
  for (const mode of ['editor', 'agent']) {
    await withDocument(async ({ store }) => {
      const initial = await store.read();
      const annotated = await store.annotate(textRequest(initial), annotationId, { from: 4, to: 15 }, 'At the gate');
      const transaction = EditorState.create({ doc: annotated.view.document.text }).update({
        changes: [{ from: 0, to: 3, insert: 'Mist' }, { from: 17, to: 20, insert: 'Mist' }],
      });
      const edited = mode === 'editor'
        ? await store.applyEditor(textRequest(annotated.view), transaction)
        : await store.replaceAll(textRequest(annotated.view), await store.search('Fog'), 'Mist', 2);
      assert.equal(edited.view.document.text, 'Mist at the gate.\nMist at the door.\nThe bell is silent.');
      assert.deepEqual(edited.view.document.annotations[0]?.range, { from: 5, to: 16 });
      const document = { ...edited.view.document, annotations: edited.view.document.annotations.map((annotation) => ({
        ...annotation, source: { ...annotation.source, version: '<fixture-specific-version>' },
      })) };
      if (mode === 'editor') editorDocument = document;
      else agentDocument = document;
      assert.deepEqual((await store.read()).document, edited.view.document);
    });
  }
  assert.deepEqual(editorDocument, agentDocument);
});

test('absent, ambiguous, incomplete, wrong-view, and stale searches cannot silently edit', async () => {
  await withDocument(async ({ store }) => {
    const initial = await store.read();
    const all = await store.search('Fog');
    const limited = await store.search('Fog', 1);
    assert.equal(limited.coverage, 'limited');
    await assert.rejects(store.replaceAll(textRequest(initial), limited, 'Mist', 2), /incomplete/);
    await assert.rejects(store.replaceAll(textRequest(initial), all, 'Mist', 1), /ambiguous/);
    await assert.rejects(store.replaceAll(textRequest(initial), await store.search('missing'), 'Mist', 1), /absent/);
    assert.deepEqual(await store.read(), initial);
    const chosen = all.matches[1];
    assert(chosen);
    await assert.rejects(store.replaceMatch(textRequest(initial), { ...chosen, viewId: randomUUID() }, 'Mist'), /different view/);
    const edited = await store.replaceMatch(textRequest(initial), chosen, 'Mist');
    assert.equal(edited.view.document.text, 'Fog at the gate.\nMist at the door.\nThe bell is silent.');
    await assert.rejects(store.replaceAll(textRequest(edited.view), all, 'Clear', 2), /different view or version/);
  });
});

test('a SQL failure writing anchors rolls back the earlier text write and version; a peer can retry', async () => {
  await withDocument(async ({ db, store, peer }) => {
    const initial = await store.read();
    const annotated = await store.annotate(textRequest(initial), randomUUID(), { from: 0, to: 3 }, 'Fog');
    await db.query(`ALTER TABLE entry ADD CONSTRAINT reject_detachment CHECK (
      field_key <> 'annotations' OR text_value NOT LIKE '%"range": null%'
    )`);
    await assert.rejects(store.apply(textRequest(annotated.view), [{ from: 0, to: 3, insert: 'Mist' }]), /check constraint/i);
    assert.deepEqual(await store.read(), annotated.view);
    const retried = await (await peer()).apply(textRequest(annotated.view), [{ from: 0, to: 0, insert: 'Thick ' }]);
    assert.equal(retried.view.document.text, `Thick ${sampleText}`);
    assert.deepEqual(retried.view.document.annotations[0]?.range, { from: 6, to: 9 });
  });
});

test('separate connections reject one concurrent text edit and retain gateway ownership and closed-turn rules', async () => {
  await withDocument(async ({ db, store, peer }) => {
    const initial = await store.read();
    await assert.rejects(store.apply(textRequest(initial, 'intruder'), [{ from: 0, to: 0, insert: 'No' }]),
      (error: unknown) => error instanceof EditError && error.code === 'owner');
    const other = await peer();
    const results = await Promise.allSettled([
      store.apply(textRequest(initial), [{ from: 0, to: 0, insert: 'First: ' }]),
      other.apply(textRequest(initial), [{ from: 0, to: 0, insert: 'Second: ' }]),
    ]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    const loser = results.find((result) => result.status === 'rejected');
    assert(loser?.status === 'rejected' && isStale(loser.reason));
    const current = await store.read();
    assert([`First: ${sampleText}`, `Second: ${sampleText}`].includes(current.document.text));
    await new Gateway(db, route).save(request(current.turn), 'Finish text editing');
    const closed = await store.read();
    await assert.rejects(store.apply(textRequest(closed), [{ from: 0, to: 0, insert: 'No' }]),
      (error: unknown) => error instanceof EditError && error.code === 'turn');
  });
});

test('same-length wrong editor state and stale undo receipts require explicit resynchronization', async () => {
  await withDocument(async ({ store }) => {
    const initial = await store.read();
    const wrong = EditorState.create({ doc: 'x'.repeat(initial.document.text.length) })
      .update({ changes: { from: 0, to: 1, insert: 'y' } });
    await assert.rejects(store.applyEditor(textRequest(initial), wrong), /different base document/);
    const edit = await store.apply(textRequest(initial), [{ from: 0, to: 3, insert: 'Mist' }]);
    const subsequent = await store.annotate(textRequest(edit.view), randomUUID(), { from: 0, to: 4 }, 'New note');
    await assert.rejects(store.undo(textRequest(subsequent.view), edit.receipt), /does not match/);
    assert.deepEqual(await store.read(), subsequent.view);
  });
});

test('saved text and anchors survive server restart, and a local receipt can restore them in a new turn', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cold-open-text-restart-'));
  let document: View['document'] | undefined;
  let receipt: Receipt | undefined;
  try {
    await withDolt(directory, async (db) => {
      await db.query('CREATE DATABASE text_edits');
      await db.query('USE text_edits');
      const store = await seedDocument(db);
      const annotated = await store.annotate(textRequest(await store.read()), randomUUID(), { from: 0, to: 3 }, 'Fog');
      const edited = await store.apply(textRequest(annotated.view), [{ from: 0, to: 3, insert: 'Mist' }]);
      document = edited.view.document;
      receipt = edited.receipt;
      await new Gateway(db, route).save(request(edited.view.turn), 'Save text and anchors');
    });
    await withDolt(directory, async (db) => {
      await db.query('USE text_edits');
      const gateway = new Gateway(db, route);
      const store = new TextStore(gateway, documentId);
      assert.deepEqual((await store.read()).document, document);
      assert.equal((await store.read()).turn.status, 'saved');
      await gateway.open('author');
      assert(receipt);
      const reverted = await store.undo(textRequest(await store.read()), receipt);
      assert.deepEqual(reverted.view.document, receipt.before);
      assert.deepEqual((await store.read()).document, receipt.before);
    });
  } finally {
    await rm(directory, { recursive: true });
  }
});
