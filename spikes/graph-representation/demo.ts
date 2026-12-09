import assert from 'node:assert/strict';
import { bytes } from './read.ts';
import { compare, comparisonPage, rawPatch } from './compare.ts';
import { snapshots } from './fixture.ts';
import { clientComparison, openTextPair, renderAgent, renderJson } from './render.ts';

const { before, after } = snapshots();
const outline = before.tree({
  roots: [{ nodeId: 'project', path: [] }], depth: 2, fields: ['title', 'children'],
}, { size: 10, maxBytes: 16_384 });
const matches = before.search('project', 'Fog at the door.', { size: 2, maxBytes: 4_096 });
const match = matches.items[0];
assert(match?.nodeId === 'arrival');
const deep = before.tree({
  roots: [{ nodeId: match.nodeId, path: ['project-act', 'act-arrival'] }],
  depth: 1, fields: ['title', 'body', 'children'], previewChars: 24,
}, { size: 10, maxBytes: 16_384 });
const prose = before.text(match.text, match.from, match.to, 4_096);
assert.equal(prose.text, 'Fog at the door.');
const comparison = compare(before, after, {
  scope: { kind: 'subtree', rootId: 'project', membership: 'union' }, includeIncomingChildren: false,
});
const differences = comparisonPage(comparison, { size: 100, maxBytes: 32_768 });
assert.equal(differences.coverage.state, 'complete');
const client = clientComparison(differences);
const pair = client.prose.find(({ entryId }) => entryId === 'arrival-body');
assert(pair);
const input = openTextPair(pair, before, after);
assert(input.before?.includes('Fog at the door.') && input.after?.includes('The door opens.'));
const patch = rawPatch(before, after);
const formats = {
  json: renderJson(differences),
  agentJsonLines: renderAgent(differences),
  hybrid: JSON.stringify({ data: differences, guidance: 'Net endpoint facts only; prose and lists have pinned retrieval handles.' }),
};
const metrics = {
  fixture: { nodes: before.exportImage().nodes.length, entries: before.exportImage().entries.length },
  navigation: {
    logicalReads: 4, sizes: [outline, matches, deep, prose].map((result) => bytes(result)),
    totalBytes: [outline, matches, deep, prose].reduce((sum, result) => sum + bytes(result), 0),
    fullSnapshotBytes: bytes(before.exportImage()), visitedNode: match.nodeId,
    returnedOutlineNodes: outline.items.length, deepRows: deep.items.length,
  },
  comparison: {
    facts: differences.items.length, structural: client.structural.length, prose: client.prose.length,
    formats: Object.fromEntries(Object.entries(formats).map(([name, text]) => [name, {
      characters: text.length, utf8Bytes: Buffer.byteLength(text),
    }])),
    rawPatchOperations: patch.length, rawPatchBytes: bytes(patch), textPairBytes: bytes(input),
  },
  evaluation: 'Deterministic assertions only: no model calls, token estimates, network round trips or latency claims.',
};
console.log('Agent comparison:\n' + formats.agentJsonLines);
console.log('\nMeasured output:\n' + JSON.stringify(metrics, null, 2));
