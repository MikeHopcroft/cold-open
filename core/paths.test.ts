import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isAbsolute, join } from './paths.ts';

test('absolute paths: POSIX, Windows drive, and UNC; not relative or drive-relative', () => {
  for (const path of ['/', '/tmp/repo', 'C:/repo', 'C:\\repo', 'c:\\', '\\\\server\\share\\repo']) {
    assert.equal(isAbsolute(path), true, path);
  }
  for (const path of ['', '.', 'repo', './repo', '..\\repo', 'C:repo']) {
    assert.equal(isAbsolute(path), false, path);
  }
});

test('join adds names with "/" and keeps a root\'s separator', () => {
  assert.equal(join('/tmp/repo', '.git', 'cold-open'), '/tmp/repo/.git/cold-open');
  assert.equal(join('C:\\work\\repo\\', 'files', 'ab'), 'C:\\work\\repo/files/ab');
  assert.equal(join('/', 'tmp'), '/tmp');
  assert.equal(join('C:\\', 'repo'), 'C:/repo');
  assert.equal(join('/tmp/repo'), '/tmp/repo');
});

test('join refuses an empty base and empty, dot, or multi-level names', () => {
  assert.throws(() => join('', 'files'), /nonempty folder/);
  for (const name of ['', '.', '..', 'a/b', 'a\\b']) {
    assert.throws(() => join('/tmp/repo', name), /Invalid path segment/, JSON.stringify(name));
  }
});
