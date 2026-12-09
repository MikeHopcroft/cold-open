import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RowDataPacket } from 'mysql2/promise';
import { commitStory } from '../dolt-story-tree/story.ts';
import { extra, ids, withFixture } from './fixture.ts';
import { HistoryReader } from './history.ts';
import type { HistoryItem, Request } from './history.ts';

const names = (items: HistoryItem[]) => items.map(({ commit }) => commit.message);

test('scoped history, recursive historical selection, paging, provenance and merge baselines', async (t) => {
  await withFixture(async ({ db, commits, boatText, boatOccurrence }) => {
    const reader = new HistoryReader(db);
    const at = (name: string) => {
      const hash = commits[name];
      assert(hash, `Missing fixture commit ${name}.`);
      return hash;
    };
    const prepare = (scope: Request['scope'], tip = at('final')) => reader.prepare({ tip, scope });

    await t.test('node history excludes unrelated and incoming-only edits; node/entry changes agree with snapshots', async () => {
      const prepared = await prepare({ kind: 'nodes', ids: [ids.boat, ids.boat] });
      const changes = await reader.all(prepared);
      assert.deepEqual(names(changes), ['final', 'kind', 'outside', 'rename', 'edit', 'Seed stable-entry story']);
      assert.deepEqual(changes, await reader.all(prepared, 'snapshots'));
      const startTrips = reader.roundTrips;
      assert.deepEqual(changes, await reader.all(prepared, 'set'));
      assert.equal(reader.roundTrips - startTrips, 1, 'Complete set-based history must use one request.');
      assert.equal(changes[1]?.changes[0]?.table, 'node');
      const rename = changes.find(({ commit }) => commit.message === 'rename')?.changes[0];
      assert(rename && rename.table === 'entry');
      assert.equal(rename.id, boatText);
      assert.equal(rename.contentChanged, false);
      assert.equal(rename.locationChanged, true);
      const incoming = await reader.prepare({
        tip: at('final'), scope: { kind: 'nodes', ids: [ids.boat] }, includeIncomingChildren: true,
      });
      assert.deepEqual(names(await reader.all(incoming)), [
        'final', 'kind', 'return', 'outside', 'leave', 'reorder', 'rename', 'edit', 'Seed stable-entry story',
      ]);
      assert.deepEqual(await reader.all(incoming, 'set'), await reader.all(incoming));
    });

    await t.test('recursive scope is pinned, deep, shared-node deduplicated and agrees with adjacency traversal', async () => {
      const found = await reader.subtree(at('shape'), ids.project);
      assert.equal(found.length, 7);
      const rows = await reader.query<RowDataPacket & { id: string }>(
        'SELECT id FROM node AS OF ? ORDER BY id', [at('shape')],
      );
      assert.deepEqual(found, rows.map(({ id }) => id));
      const entries = await reader.query<RowDataPacket & { node_id: string; ref_id: string }>(
        "SELECT node_id, ref_id FROM entry AS OF ? WHERE field_key = 'children' AND type = 'ref'", [at('shape')],
      );
      const expected = new Set([ids.project]);
      const queue: string[] = [ids.project];
      for (let id = queue.shift(); id; id = queue.shift()) {
        for (const row of entries.filter((row) => row.node_id === id)) {
          if (!expected.has(row.ref_id)) { expected.add(row.ref_id); queue.push(row.ref_id); }
        }
      }
      assert.deepEqual(found, [...expected].sort());
      assert.deepEqual(await reader.subtree(at('shape'), ids.arrival), [ids.arrival, ids.boat, ids.key].sort());
      assert.deepEqual(await reader.subtree(at('outside'), ids.arrival), [ids.arrival, ids.key].sort());
      await assert.rejects(reader.subtree(at('final'), extra.transient), /Root is absent/);
    });

    await t.test('fixed versus historical membership handles moves, deletion and edits while outside', async () => {
      const fixed = await prepare({ kind: 'fixed-subtree', rootId: ids.arrival, revision: at('shape') });
      const historical = await prepare({ kind: 'historical-subtree', rootId: ids.arrival });
      const fixedChanges = await reader.all(fixed);
      const historicalChanges = await reader.all(historical);
      assert(names(fixedChanges).includes('outside'));
      assert(!names(historicalChanges).includes('outside'));
      assert(!names(fixedChanges).includes('remove'));
      assert(names(historicalChanges).includes('remove'));
      assert(names(historicalChanges).includes('delete'));
      assert.deepEqual(fixedChanges, await reader.all(fixed, 'snapshots'));
      assert.deepEqual(historicalChanges, await reader.all(historical, 'snapshots'));
      assert.deepEqual(fixedChanges, await reader.all(fixed, 'set'));
      assert.deepEqual(historicalChanges, await reader.all(historical, 'set'));
      const deleted = await prepare({ kind: 'nodes', ids: [extra.transient] });
      assert.deepEqual(names(await reader.all(deleted)), ['delete', 'remove', 'create']);
      assert.deepEqual(await reader.all(deleted, 'set'), await reader.all(deleted));
      await assert.rejects(prepare({ kind: 'fixed-subtree', rootId: extra.transient }), /Root is absent/);
    });

    await t.test('repeated values, copies, reorders and moves retain occurrence identity', async () => {
      const prepared = await prepare({ kind: 'nodes', ids: [ids.arrival, ids.discovery, ids.project] });
      const all = await reader.all(prepared);
      const change = (name: string, id: string) => all.find(({ commit }) => commit.message === name)
        ?.changes.find((row) => row.id === id);
      assert.equal(change('copy', extra.copy)?.kind, 'added');
      assert.equal(change('repeated', extra.repeated)?.kind, 'added');
      for (const name of ['reorder', 'leave', 'return']) {
        assert.equal(change(name, boatOccurrence)?.contentChanged, false);
        assert.equal(change(name, boatOccurrence)?.locationChanged, true);
      }
      assert.deepEqual(all, await reader.all(prepared, 'snapshots'));
      assert.deepEqual(all, await reader.all(prepared, 'set'));
    });

    await t.test('version-bound pagination covers empty scan pages and rejects another query cursor', async () => {
      const prepared = await reader.prepare({ tip: 'main', scope: { kind: 'nodes', ids: [ids.boat] } });
      const expected = await reader.all(prepared);
      const collected: HistoryItem[] = [];
      let page = await reader.page(prepared, { size: 1, scanLimit: 1 });
      let emptyPages = 0;
      while (true) {
        collected.push(...page.items);
        if (!page.items.length) emptyPages++;
        if (!page.next) break;
        page = await reader.page(prepared, { cursor: page.next, size: 1, scanLimit: 1 });
      }
      assert(emptyPages > 0);
      assert.deepEqual(collected, expected);
      for (const scanLimit of [1, 5, 100]) {
        const setItems: HistoryItem[] = [];
        let setPage = await reader.page(prepared, { size: 2, scanLimit, strategy: 'set' });
        while (true) {
          setItems.push(...setPage.items);
          if (!setPage.next) break;
          setPage = await reader.page(prepared, { cursor: setPage.next, size: 2, scanLimit, strategy: 'set' });
        }
        assert.deepEqual(setItems, expected);
      }
      const cursor = (await reader.page(prepared, { size: 1 })).next;
      assert(cursor);
      const other = await prepare({ kind: 'nodes', ids: [ids.key] });
      await assert.rejects(reader.page(other, { cursor }), /another query/);
      await assert.rejects(reader.page(prepared, { cursor: { ...cursor, offset: -1 } }), /Invalid cursor/);
      await assert.rejects(reader.page(prepared, { size: 0 }), /positive integer/);
      await db.query("UPDATE entry SET text_value = 'Later.' WHERE entry_id = ?", [boatText]);
      assert.deepEqual(await reader.all(prepared), expected, 'Working changes must not appear as commits.');
      assert.deepEqual(await reader.all(prepared, 'set'), expected);
      await commitStory(db, 'Advance branch');
      assert.deepEqual(await reader.all(prepared), expected);
      assert.deepEqual(await reader.all(prepared, 'set'), expected);
      const advanced = await reader.prepare({ tip: 'main', scope: { kind: 'nodes', ids: [ids.boat] } });
      await assert.rejects(reader.page(advanced, { cursor }), /another query/);
      const empty = await prepare({ kind: 'nodes', ids: [ids.boat] }, `${at('seed')}~1`);
      const startTrips = reader.roundTrips;
      assert.deepEqual(await reader.all(empty, 'set'), []);
      assert.equal(reader.roundTrips - startTrips, 0, 'Root-only history has no revision pairs to compare.');
    });

    await t.test('row, content and location provenance differ; native row blame is not text blame', async () => {
      const prepared = await prepare({ kind: 'nodes', ids: [ids.boat] }, at('rename'));
      assert.deepEqual(await reader.provenance(prepared, boatText), {
        entryId: boatText, row: at('rename'), location: at('rename'), content: at('edit'), creation: at('seed'),
      });
      const occurrences = await prepare({ kind: 'nodes', ids: [ids.arrival, ids.discovery] });
      const provenance = await reader.provenance(occurrences, boatOccurrence);
      assert.equal(provenance.creation, at('seed'));
      assert.equal(provenance.content, at('seed'));
      assert.equal(provenance.location, at('return'));
      const native = await reader.query<RowDataPacket & { commit: string }>(
        'SELECT `commit` FROM dolt_blame_entry AS OF ? WHERE entry_id = ?', [at('rename'), boatText],
      );
      assert.equal(native[0]?.commit, at('rename'));
      const snapshots = await reader.query<RowDataPacket & { commit_hash: string }>(
        'SELECT commit_hash FROM dolt_history_entry WHERE entry_id = ? AND commit_hash = ?',
        [boatText, at('unrelated')],
      );
      assert.equal(snapshots.length, 1, 'Unchanged rows also appear in history snapshots.');
    });

    await t.test('provenance follows an entry through owners outside the selected current scope', async () => {
      await db.query('CALL DOLT_CHECKOUT(?, ?, ?)', ['-b', 'history/provenance', at('final')]);
      await db.query('UPDATE entry SET node_id = ? WHERE entry_id = ?', [ids.discovery, boatText]);
      await commitStory(db, 'Move field outside');
      await db.query("UPDATE entry SET text_value = 'Edited outside.' WHERE entry_id = ?", [boatText]);
      const outside = await commitStory(db, 'Change outside owner');
      await db.query('UPDATE entry SET node_id = ? WHERE entry_id = ?', [ids.boat, boatText]);
      const returned = await commitStory(db, 'Return field');
      const prepared = await prepare({ kind: 'nodes', ids: [ids.boat] }, returned);
      assert.deepEqual(await reader.provenance(prepared, boatText), {
        entryId: boatText, row: returned, location: returned, content: outside, creation: at('seed'),
      });
      await db.query('CALL DOLT_CHECKOUT(?)', ['main']);
    });

    await t.test('ID-only recursive CTE handles deep paths and repeated/cyclic reachability without path explosion', async () => {
      await db.query('CALL DOLT_CHECKOUT(?, ?, ?)', ['-b', 'history/deep', at('final')]);
      const count = 80;
      const id = (n: number) => `70000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
      await db.query('INSERT INTO node (id, kind) VALUES ?',
        [Array.from({ length: count }, (_, n) => [id(n), 'beat'])]);
      const rows = Array.from({ length: count }, (_, n) => [
        `80000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`, id(n), 'children', '', 'list', null,
      ]);
      for (let n = 0; n < count - 1; n++) {
        rows.push([`90000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`, id(n), 'children', 'a', 'ref', id(n + 1)]);
      }
      await db.query('INSERT INTO entry (entry_id, node_id, field_key, pos, type, ref_id) VALUES ?', [rows]);
      const deep = await commitStory(db, 'Deep path');
      assert.equal((await reader.subtree(deep, id(0))).length, count);
      const historical = await prepare({ kind: 'historical-subtree', rootId: id(0) }, deep);
      assert.deepEqual(await reader.all(historical, 'set'), await reader.all(historical));
      // Invalid hierarchy injected directly to probe traversal safety, not an accepted edit.
      await db.query(`INSERT INTO entry (entry_id, node_id, field_key, pos, type, ref_id)
        VALUES (?, ?, 'children', 'a', 'ref', ?)`,
      ['90000000-0000-4000-8000-000000000099', id(count - 1), id(0)]);
      const cycle = await commitStory(db, 'Traversal cycle probe');
      assert.equal((await reader.subtree(cycle, id(0))).length, count);
      await db.query('CALL DOLT_CHECKOUT(?)', ['main']);
    });

    await t.test('slash branches, first/all-parent traversal, merge baselines and unrelated branches', async () => {
      await db.query('CALL DOLT_CHECKOUT(?, ?, ?)', ['-b', 'history/side', at('final')]);
      await db.query("UPDATE entry SET text_value = 'Side edit.' WHERE node_id = ? AND field_key = 'text'", [ids.key]);
      const side = await commitStory(db, 'Side edit');
      const slash = await prepare({ kind: 'nodes', ids: [ids.key] }, 'history/side');
      assert.equal(slash.tip, side);
      const qualified = await reader.query('SELECT id FROM `graph_history/history/side`.node WHERE id = ?', [ids.key]);
      assert.equal(qualified.length, 1);
      await db.query('CALL DOLT_CHECKOUT(?)', ['main']);
      await db.query("UPDATE entry SET text_value = 'Main edit.' WHERE node_id = ? AND field_key = 'text'", [ids.door]);
      const main = await commitStory(db, 'Main edit');
      await db.query('CALL DOLT_MERGE(?, ?, ?, ?)',
        ['history/side', '-m', 'Merge side', '--author=History spike <history@example.invalid>']);
      const first = await reader.prepare({ tip: 'HEAD', scope: { kind: 'nodes', ids: [ids.key] } });
      const all = await reader.prepare({ tip: 'HEAD', scope: { kind: 'nodes', ids: [ids.key] }, ancestry: 'all-parents' });
      assert.deepEqual(first.commits[0]?.parents, [main, side]);
      assert(!first.commits.some(({ hash }) => hash === side));
      assert(all.commits.some(({ hash }) => hash === side));
      const firstChanges = await reader.all(first);
      const allChanges = await reader.all(all);
      assert.equal(firstChanges[0]?.commit.message, 'Merge side');
      assert.equal(firstChanges[0]?.baseline, main);
      assert(names(allChanges).includes('Side edit'));
      assert.equal(new Set(allChanges.map(({ commit }) => commit.hash)).size, allChanges.length);
      assert.deepEqual(allChanges, await reader.all(all, 'snapshots'));
      assert.deepEqual(allChanges, await reader.all(all, 'set'));
      assert.deepEqual(firstChanges, await reader.all(first, 'set'));
      const pinnedMain = await prepare({ kind: 'nodes', ids: [ids.key] }, main);
      assert(!names(await reader.all(pinnedMain)).includes('Side edit'));
      assert.deepEqual(await reader.all(pinnedMain, 'set'), await reader.all(pinnedMain));
    });
  });
});
