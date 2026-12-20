import assert from 'node:assert/strict';
import type { ProjectSession } from '../core/session.ts';

/**
 * The stage 4 scenario (the spike's plan, spikes/browser-git-authoring/plan.md, steps 1-9): an author turn of small edits,
 * committed, then an agent turn that reviews the commit, acts on the author's
 * note, and commits. Each step asserts content, identity, order, references,
 * and anchors before the next begins. The agent turn itself runs elsewhere:
 * scenario.test.ts uses a scripted model, eval/run-scenario.ts a live one.
 */

type Json = any;

export const scenes = { actI: 'script/acts/act-i/scenes', actII: 'script/acts/act-ii/scenes' };
export const i1 = `${scenes.actI}/i-1-cucumber-sandwiches-and-marriage`;
export const i1Text = `${i1}/text`;
const beat = `${i1}/beats/algernon-prizes-the-expression-of-his-piano-playing`;
const i9 = `${scenes.actI}/i-9-packing-for-bunbury`;
const i9Fresh = `${scenes.actI}/i-9-off-to-the-country`;
const i10 = `${scenes.actI}/i-10-the-shirt-cuff-secret`;
export const note = 'annotations/lane-listen';
export const noteBody = 'Change "listen" to "overhear" in this line.';
export const laneLine = 'I didn’t think it proper to listen, sir.';
export const revisedLine = 'I didn’t think it proper to overhear, sir.';

export const agentRequest = 'The writer has just committed a round of edits. Review what changed in that commit, then act '
  + 'on the open note they left: make the change it asks for and mark the note resolved. Then commit with a short summary.';

/** What the author turn leaves for the agent turn to be checked against. */
export interface AuthorResult {
  readonly initialCommit: string;
  readonly authorCommit: string;
  /** Scene identities by name, followed through renames and moves. */
  readonly ids: Readonly<Record<'i1' | 'i9' | 'i10' | 'ii1' | 'ii2', string>>;
  /** Each act's scene identities, in order, after the author turn. */
  readonly order: { readonly actI: readonly string[]; readonly actII: readonly string[] };
}

const ids = (session: ProjectSession, collection: string): string[] =>
  (session.outline({ address: collection, ids: true, limit: 200 }) as Json).entries.map((entry: Json) => entry.$id);
const idAt = (session: ProjectSession, address: string): string => (session.read({ address }) as Json).$id;
const lineOf = (session: ProjectSession, text: string): number => {
  const { matches } = session.search({ query: text, scope: i1Text }) as Json;
  assert.equal(matches.length, 1, `exactly one "${text}"`);
  return matches[0].line;
};
const annotation = (session: ProjectSession): Json => (session.read({ address: note }) as Json).fields;
const quoteOf = (session: ProjectSession): string | undefined =>
  (session.read({ address: i1Text, lines: { from: 1, to: 200 } }) as Json).annotations
    ?.find((entry: Json) => entry.address === note)?.quote;

async function edit(session: ProjectSession, ...operations: unknown[]): Promise<Json> {
  return session.edit({ revision: session.revision, operations });
}

/** Steps 1-8: the author's turn, ending with a commit. */
export async function authorTurn(session: ProjectSession): Promise<AuthorResult> {
  const [initial] = (await session.history({}) as Json).commits;
  const initialCommit: string = initial.commit;
  const act1Before = ids(session, scenes.actI);
  const act2Before = ids(session, scenes.actII);
  const sceneIds = {
    i1: idAt(session, i1), i9: idAt(session, i9), i10: idAt(session, i10), ii1: act2Before[0]!, ii2: act2Before[1]!,
  };
  const [ii1, ii2] = (session.outline({ address: scenes.actII, limit: 2 }) as Json).entries.map((entry: Json) => entry.address);

  // 1. Read the outline and search for a passage.
  const outline = session.outline({ address: scenes.actI }) as Json;
  assert.equal(outline.node.count, 10);
  const line = lineOf(session, 'polite');

  // 2. Edit a beat and replace a selected passage; the play's curly apostrophe is kept.
  const step2 = await edit(session,
    { op: 'setField', field: `${beat}/text`, value: 'Algernon plays, and prizes his own expression.' },
    { op: 'replaceText', field: i1Text, find: "I didn't think it polite to listen, sir.", replace: "I didn't think it proper to listen, sir." });
  assert.deepEqual(step2.changes.map((change: Json) => [change.kind, change.address]),
    [['textEdited', i1Text], ['fieldChanged', `${beat}/text`]]);
  assert.deepEqual(step2.changes[0].words.map((word: Json) => [word.line, word.removed, word.added]), [[line, 'polite', 'proper']]);
  assert.equal(lineOf(session, laneLine), line);

  // 3. Annotate the line, then edit text before it: the anchor shifts and keeps its quote.
  await edit(session, { op: 'annotate', field: i1Text, slug: 'lane-listen', body: noteBody, find: laneLine });
  const anchored = annotation(session);
  assert.deepEqual([anchored.touched, anchored.resolved], [false, false]);
  const step3 = await edit(session, { op: 'replaceText', field: i1Text, find: 'playing, Lane?', replace: 'playing, Mr. Lane?' });
  assert.deepEqual(step3.changes.filter((change: Json) => change.kind === 'annotation').map((change: Json) => change.effect), ['remapped']);
  const remapped = annotation(session);
  assert.deepEqual(remapped.range, { from: anchored.range.from + 4, to: anchored.range.to + 4 });
  assert.equal(remapped.touched, false);
  assert.equal(quoteOf(session), laneLine);

  // 4. Retitle without freshening: the address stays.
  await edit(session, { op: 'retitle', node: i9, title: 'I.9 - Off to the Country' });
  assert.equal((session.read({ address: i9 }) as Json).fields.title, 'I.9 - Off to the Country');

  // 5. Freshen the slug: same identity, new address, only project.json written.
  const step5 = await edit(session, { op: 'freshenSlug', node: i9 });
  assert.deepEqual(step5.changes.map((change: Json) => [change.kind, change.from, change.to]), [['slugChanged', i9, i9Fresh]]);
  assert.deepEqual(step5.files.written, ['project.json']);
  assert.equal(idAt(session, i9Fresh), sceneIds.i9);

  // 6. Swap two sibling slugs in one batch; a separate collision is refused and writes nothing.
  const slug = (address: string) => address.split('/').pop()!;
  await edit(session, { op: 'setSlug', node: ii1, slug: slug(ii2) }, { op: 'setSlug', node: ii2, slug: slug(ii1) });
  assert.deepEqual([idAt(session, ii1), idAt(session, ii2)], [sceneIds.ii2, sceneIds.ii1]);
  const before = session.revision;
  await assert.rejects(edit(session, { op: 'setSlug', node: i10, slug: slug(i9Fresh) }),
    (error: Json) => error.code === 'collision' && error.details.address === i9Fresh);
  assert.equal(session.revision, before);
  assert.equal(idAt(session, i10), sceneIds.i10);

  // 7. Move I.10 to the start of Act II: identity kept, both acts otherwise in their old order.
  const step7 = await edit(session, { op: 'move', node: i10, toCollection: scenes.actII, atStart: true });
  assert.deepEqual(step7.files.written, ['project.json']);
  const order = { actI: ids(session, scenes.actI), actII: ids(session, scenes.actII) };
  assert.deepEqual(order.actI, act1Before.filter((id) => id !== sceneIds.i10));
  assert.deepEqual(order.actII, [sceneIds.i10, ...act2Before]);
  assert.equal(idAt(session, `${scenes.actII}/i-10-the-shirt-cuff-secret`), sceneIds.i10);
  assert.equal(annotation(session).target.$ref.path, i1Text, 'the note still targets I.1');

  // 8. Complete the author turn.
  const committed = await session.commit({ summary: 'Author pass: Lane\'s reply, I.9 title, Act II order' }) as Json;
  assert.equal(committed.parent, initialCommit);
  assert.equal((await session.status() as Json).uncommitted, 0);
  return { initialCommit, authorCommit: committed.commit, ids: sceneIds, order };
}

/**
 * Step 9: checks the agent's turn. The agent must have reviewed the author's
 * commit, changed only the noted word, resolved (or removed) the note, and
 * committed on top of the author's commit.
 */
export async function checkAgentTurn(session: ProjectSession, author: AuthorResult, toolsCalled: readonly string[]): Promise<void> {
  assert(toolsCalled.includes('changes'), `the agent reviewed the commit with changes: ${toolsCalled.join(', ')}`);
  assert.equal((await session.status() as Json).uncommitted, 0, 'the agent committed its work');
  const [head, parent] = (await session.history({ limit: 2 }) as Json).commits;
  assert.equal(head.parent, author.authorCommit, 'the agent committed on top of the author');
  assert.equal(parent.commit, author.authorCommit);

  const changes = (await session.changes({ from: author.authorCommit, to: 'HEAD' }) as Json).changes;
  const text = changes.filter((change: Json) => change.kind === 'textEdited');
  assert.deepEqual(text.map((change: Json) => change.address), [i1Text], JSON.stringify(changes));
  assert.deepEqual(text[0].words.map((word: Json) => [word.removed, word.added]), [['listen', 'overhear']]);
  assert.equal(lineOf(session, revisedLine), lineOf(session, 'Mr. Lane?') + 3);

  const removed = changes.some((change: Json) => change.kind === 'removed' && change.address === note);
  if (!removed) {
    const fields = annotation(session);
    assert.equal(fields.resolved, true, 'the note is resolved');
    assert.notEqual(fields.range, null, 'the note stays attached');
    assert.equal(quoteOf(session), revisedLine);
  }
  const unexpected = changes.filter((change: Json) => change.address !== i1Text && !String(change.address).startsWith(note));
  assert.deepEqual(unexpected, [], 'nothing else changed');
  assert.deepEqual(ids(session, scenes.actI), author.order.actI);
  assert.deepEqual(ids(session, scenes.actII), author.order.actII);
}
