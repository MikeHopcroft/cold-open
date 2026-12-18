import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseArguments, parseCommand } from './explore.ts';

test('console commands map positional and key=value arguments to tool arguments', () => {
  assert.deepEqual(parseCommand('outline script/acts depth=2 limit=10'),
    { tool: 'outline', args: { address: 'script/acts', depth: 2, limit: 10 } });
  assert.deepEqual(parseCommand('read a/b/text lines=8-12'),
    { tool: 'read', args: { address: 'a/b/text', lines: { from: 8, to: 12 } } });
  assert.deepEqual(parseCommand('search "Lady Bracknell" scope="script/acts" limit=3'),
    { tool: 'search', args: { query: 'Lady Bracknell', scope: 'script/acts', limit: 3 } });
  assert.deepEqual(parseCommand('search "a=b \\"quoted\\""'), { tool: 'search', args: { query: 'a=b "quoted"' } });
  assert.deepEqual(parseCommand('outline ""'), { tool: 'outline', args: { address: '' } });
  assert.deepEqual(parseCommand('search 42'), { tool: 'search', args: { query: '42' } });
  assert.deepEqual(parseCommand('search x types=scene,beat fields=text summary=true'),
    { tool: 'search', args: { query: 'x', types: ['scene', 'beat'], fields: ['text'], summary: true } });
  assert.deepEqual(parseCommand('read {"address": "script", "lines": {"from": 1, "to": 2}}'),
    { tool: 'read', args: { address: 'script', lines: { from: 1, to: 2 } } });
  assert.deepEqual(parseCommand('describe'), { tool: 'describe', args: {} });
  assert.deepEqual(parseCommand('commit true'), { tool: 'commit', args: { summary: 'true' } });
  assert.deepEqual(parseCommand('changes 0a3d779 to=HEAD'), { tool: 'changes', args: { from: '0a3d779', to: 'HEAD' } });
  assert.deepEqual(parseCommand('outline /'), { tool: 'outline', args: { address: '' } });
  assert.deepEqual(parseCommand('search x scope=/'), { tool: 'search', args: { query: 'x', scope: '' } });
  assert.equal(parseCommand('  # comment'), null);
  assert.equal(parseCommand(''), null);
});

test('console commands reject extra positional arguments and unterminated quotes', () => {
  assert.throws(() => parseCommand('read a b'), /Unexpected positional argument "b"/);
  assert.throws(() => parseCommand('search "open'), /Unterminated quote/);
});

test('shell-split arguments keep their quoting', () => {
  assert.deepEqual(parseArguments(['search', "I didn't think", 'limit=3']),
    { tool: 'search', args: { query: "I didn't think", limit: 3 } });
  assert.deepEqual(parseArguments(['search', 'a = b']), { tool: 'search', args: { query: 'a = b' } });
  assert.deepEqual(parseArguments(['outline', '/']), { tool: 'outline', args: { address: '' } });
  assert.deepEqual(parseArguments(['read', '{"address":"script"}']), { tool: 'read', args: { address: 'script' } });
});

test('edit shorthand builds a one-operation batch', () => {
  assert.deepEqual(parseArguments(['edit', 'replaceText', 'field=a/text', 'find=I said 42', 'replace=true',
    'expectedCount=2', 'dryRun=true']), {
    tool: 'edit',
    args: { dryRun: true, operations: [{ op: 'replaceText', field: 'a/text', find: 'I said 42', replace: 'true', expectedCount: 2 }] },
  });
  assert.deepEqual(parseCommand('edit retitle node=a title="New title"'),
    { tool: 'edit', args: { operations: [{ op: 'retitle', node: 'a', title: 'New title' }] } });
  assert.deepEqual(parseCommand('edit {"operations": []}'), { tool: 'edit', args: { operations: [] } });
});
