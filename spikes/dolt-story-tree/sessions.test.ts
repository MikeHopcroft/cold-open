import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Connection, RowDataPacket } from 'mysql2/promise';
import { commitStory, headHash, ids, nodeById, readStory, updateText } from './story.ts';
import { withStory } from './test-support.ts';

async function activeBranch(db: Connection): Promise<string> {
  const [rows] = await db.query<(RowDataPacket & { branch: string })[]>(
    'SELECT ACTIVE_BRANCH() AS branch',
  );
  assert(rows[0]);
  return rows[0].branch;
}

test('branch-pinned sessions isolate working edits and commits, including after reconnect', async () => {
  await withStory(async ({ db, initial, initialHash, openSession }) => {
    await db.query('CALL DOLT_BRANCH(?, ?)', ['author', initialHash]);
    await db.query('CALL DOLT_BRANCH(?, ?)', ['agent', initialHash]);
    const author = await openSession('author');
    const agent = await openSession('agent');
    assert.equal(await activeBranch(author), 'author');
    assert.equal(await activeBranch(agent), 'agent');
    await Promise.all([
      updateText(author, ids.arrival, 'title', 'Author arrival'),
      updateText(agent, ids.arrival, 'title', 'Agent arrival'),
    ]);
    const authorExpected = structuredClone(initial);
    const agentExpected = structuredClone(initial);
    nodeById(authorExpected, ids.arrival).fields.title = 'Author arrival';
    nodeById(agentExpected, ids.arrival).fields.title = 'Agent arrival';
    assert.deepEqual(await readStory(author), authorExpected);
    assert.deepEqual(await readStory(agent), agentExpected);
    assert.equal(await headHash(author), initialHash, 'A SQL edit is not yet a Dolt commit.');
    assert.equal(await headHash(agent), initialHash);
    assert.deepEqual(await readStory(db), initial);
    const authorHash = await commitStory(author, 'Author turn');
    assert.deepEqual(await readStory(agent), agentExpected);
    assert.equal(await headHash(agent), initialHash, 'Committing author must not advance agent.');
    const agentHash = await commitStory(agent, 'Agent turn');
    assert.notEqual(authorHash, agentHash);
    await author.end();
    await agent.end();

    const reconnectedAuthor = await openSession('author');
    const reconnectedAgent = await openSession('agent');
    assert.equal(await activeBranch(reconnectedAuthor), 'author');
    assert.equal(await activeBranch(reconnectedAgent), 'agent');
    assert.equal(await headHash(reconnectedAuthor), authorHash);
    assert.equal(await headHash(reconnectedAgent), agentHash);
    assert.deepEqual(await readStory(reconnectedAuthor), authorExpected);
    assert.deepEqual(await readStory(reconnectedAgent), agentExpected);
    assert.equal(await headHash(reconnectedAuthor, 'HEAD^1'), initialHash);
    assert.equal(await headHash(reconnectedAgent, 'HEAD^1'), initialHash);
    assert.deepEqual(await readStory(db), initial);
    assert.equal(await headHash(db), initialHash);
  });
});

test('checkout changes only its own session, not another connection to the same branch', async () => {
  await withStory(async ({ db, initial, initialHash, openSession }) => {
    await db.query('CALL DOLT_BRANCH(?, ?)', ['author', initialHash]);
    await db.query('CALL DOLT_BRANCH(?, ?)', ['agent', initialHash]);
    const switched = await openSession('author');
    const unchanged = await openSession('author');
    await switched.query('CALL DOLT_CHECKOUT(?)', ['agent']);
    assert.equal(await activeBranch(switched), 'agent');
    assert.equal(await activeBranch(unchanged), 'author');
    await updateText(switched, ids.arrival, 'title', 'Only on agent');
    const agentHash = await commitStory(switched, 'Commit after a session-local checkout');
    const expected = structuredClone(initial);
    nodeById(expected, ids.arrival).fields.title = 'Only on agent';
    assert.deepEqual(await readStory(switched), expected);
    assert.deepEqual(await readStory(unchanged), initial);
    assert.equal(await headHash(unchanged), initialHash);
    const freshAuthor = await openSession('author');
    const freshAgent = await openSession('agent');
    assert.deepEqual(await readStory(freshAuthor), initial);
    assert.deepEqual(await readStory(freshAgent), expected);
    assert.equal(await headHash(freshAgent), agentHash);
    assert.deepEqual(await readStory(db), initial);
    assert.equal(await headHash(db), initialHash);
  });
});
