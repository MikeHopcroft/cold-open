import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProjectSession } from '../core/session.ts';
import type { JournalFilesystem } from '../core/journal.ts';
import * as fs from 'node:fs';
import { cleanupWorkspace, createFixtureRepository } from '../tests/support/workspace.ts';
import { checkEdit, editCardIds } from './check-edits.ts';
import { checkRead, editCards, loadFixture, readCards, requests } from './regression.ts';

const fixture = loadFixture();
const card = (id: string) => readCards.find((item) => item.id === id)!;
const i1 = 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage';

test('computed keys agree with the facts found by earlier runs', () => {
  const key = (id: string) => card(id).expected(fixture) as any;
  assert.deepEqual(key('A1'), [10, 14, 7]);
  assert.deepEqual(key('A4').map((address: string) => address.split('/').pop()),
    ['iii-3-fortune-guardianship-and-a-standoff', 'iii-7-ernest-john-moncrieff']);
  assert.equal(key('A10'), 'script/acts/act-iii');
  assert.deepEqual(key('B1'), { address: 'script/acts/act-i/scenes/i-3-tea-with-lady-bracknell/text', lines: [9] });
  assert.deepEqual(key('B10').lines, [30]);
  assert.deepEqual(key('C1'), { address: `${i1}/text`, lines: [12] });
  assert.equal(key('C6').address, 'script/acts/act-i/scenes/i-6-the-hand-bag-interview/text');
  assert.equal(key('D4'), 'script/acts/act-i/scenes/i-4-the-importance-of-the-name-ernest');
  assert.equal(key('B6').length, 7);
  assert.equal(key('D5').length, 3);
  assert(key('B8').includes('script/title'));
  assert.deepEqual(key('F1'), { count: 30 });
});

test('correct answers pass and wrong ones fail with a reason', () => {
  for (const item of readCards) {
    const expected = item.expected(fixture) as any;
    const answer = expected && typeof expected === 'object' && 'lines' in expected
      ? { address: expected.address, line: expected.lines[0] }
      : expected;
    assert.equal(checkRead(item, answer, fixture), null, item.id);
  }
  assert.equal(checkRead(card('A4'), [...card('A4').expected(fixture) as string[]].reverse(), fixture), null);
  assert.equal(checkRead(card('C6'), { address: 'script/acts/act-i/scenes/i-6-the-hand-bag-interview/text', line: 112 }, fixture), null);
  assert.match(checkRead(card('B1'), { address: 'script/acts/act-i/scenes/i-3-tea-with-lady-bracknell/text', line: 11 }, fixture)!, /line 9 or 10/);
  assert.match(checkRead(card('E1'), { quote: 'sir.' }, fixture)!, /polite/);
  assert.match(checkRead(card('E1'), { quote: 'think it polite, sir' }, fixture)!, /occurs 0 times/);
  assert.match(checkRead(card('F1'), { count: 29 }, fixture)!, /expected 30 or/);
  assert.equal(checkRead(card('A2'), undefined, fixture), 'no answer');
});

test('annotation cards check the note, and H18 fails when the note detaches', async (t) => {
  const run = async (operations: unknown[][]) => {
    const { workspace } = await createFixtureRepository();
    t.diagnostic(`disk workspace: ${workspace.directory}`);
    try {
      const session = await ProjectSession.openWritable(fs as unknown as JournalFilesystem, workspace.repositoryDirectory);
      for (const batch of operations) await session.edit({ revision: session.revision, operations: batch });
      return await checkEdit('H18', workspace.repositoryDirectory);
    } finally {
      await cleanupWorkspace(workspace);
    }
  };
  const note = { op: 'annotate', field: `${i1}/text`, slug: 'tone', body: 'Check tone.', find: "I didn't think it polite to listen, sir." };
  const kept = await run([[note], [{ op: 'replaceText', field: `${i1}/text`, find: 'it polite', replace: 'it proper' }]]);
  assert.deepEqual(kept, { passed: true, name: 'curly kept', diff: [] });
  const sceneText = fixture.scenes[0]!.text;
  const detached = await run([[note], [{ op: 'setField', field: `${i1}/text`, value: sceneText.replace('it polite', 'it proper') }]]);
  assert.equal(detached.passed, false);
  assert(detached.diff.includes('annotation range null'), JSON.stringify(detached.diff));
});

test('H5 accepts a new scene with any slug and text, holding I.1\'s last beat', async (t) => {
  const { workspace } = await createFixtureRepository();
  t.diagnostic(`disk workspace: ${workspace.directory}`);
  try {
    const session = await ProjectSession.openWritable(fs as unknown as JournalFilesystem, workspace.repositoryDirectory);
    await session.edit({
      revision: session.revision,
      operations: [
        { op: 'insert', collection: 'script/acts/act-i/scenes', after: i1, label: '@dinner',
          value: { $slug: 'after-dinner', title: 'I.1a - After Dinner', text: 'ALGERNON.\nWell.', beats: [] } },
        { op: 'move', node: `${i1}/beats/algernon-dismisses-lane-then-blames-the-lower-orders`, toCollection: '@dinner/beats' },
      ],
    });
    assert.deepEqual(await checkEdit('H5', workspace.repositoryDirectory),
      { passed: true, name: 'new scene after I.1 with its last beat', diff: [] });
  } finally {
    await cleanupWorkspace(workspace);
  }
});

test('every card has a request, and regression.md shows each request verbatim', () => {
  const document = fs.readFileSync(new URL('./regression.md', import.meta.url), 'utf8');
  for (const item of [...readCards, ...editCards]) {
    const request = requests[item.id];
    assert(request, `${item.id} has a request`);
    assert(document.includes(`| ${item.id} | ${request} |`), `${item.id}: regression.md shows "${request}"`);
  }
});

test('every regression edit card has a check, and H16 accepts only the first three replies', async (t) => {
  assert.deepEqual(editCards.map((item) => item.id).filter((id) => !editCardIds.includes(id)), []);
  const { workspace } = await createFixtureRepository();
  t.diagnostic(`disk workspace: ${workspace.directory}`);
  try {
    const session = await ProjectSession.openWritable(fs as unknown as JournalFilesystem, workspace.repositoryDirectory);
    await session.edit({
      revision: session.revision,
      operations: [{ op: 'replaceText', field: `${i1}/text`, find: 'sir.', replace: 'sir!', expectedCount: 3, lines: { from: 12, to: 27 } }],
    });
    assert.equal((await checkEdit('H16', workspace.repositoryDirectory)).passed, true);
    assert.equal((await checkEdit('H8', workspace.repositoryDirectory)).passed, false);
  } finally {
    await cleanupWorkspace(workspace);
  }
});
