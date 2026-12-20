import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { sha256Hex } from './hash.ts';

test('sha256Hex matches Node\'s SHA-256 of the UTF-8 bytes', () => {
  for (const text of ['', 'I didn’t think it polite to listen, sir.', 'line one\nline two', 'émigré — 😀']) {
    assert.equal(sha256Hex(text), createHash('sha256').update(text, 'utf8').digest('hex'), JSON.stringify(text));
  }
});
