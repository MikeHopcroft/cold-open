import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { characterClasses, findAll, ignored, isBlankQuery, literal, preserveUnchanged } from './textmatch.ts';

const fixture = fileURLToPath(new URL('../fixtures/earnest', import.meta.url));

function matched(text: string, query: string): string[] {
  return findAll(text, query).map(({ from, to }) => text.slice(from, to));
}

test('quotes match across straight and typographic forms in both directions', () => {
  assert.deepEqual(matched('I didn’t think it polite', "didn't"), ['didn’t']);
  assert.deepEqual(matched("Lane's account", 'Lane’s'), ["Lane's"]);
  assert.deepEqual(matched('‘Quite so,’ he said', "'Quite so,'"), ['‘Quite so,’']);
  assert.deepEqual(matched('She said “Ernest.”', 'said "Ernest."'), ['said “Ernest.”']);
});

test('dashes, hyphen variants, and ellipses match their spellings', () => {
  assert.deepEqual(matched('any one can—but', 'can--but'), ['can—but']);
  assert.deepEqual(matched('any one can—but', 'can–but'), ['can—but']);
  assert.deepEqual(matched('Half\u2011Moon Street', 'Half-Moon'), ['Half\u2011Moon']);
  assert.deepEqual(matched('Half-Moon Street', 'Half—Moon'), []);
  assert.deepEqual(matched('herself . . . And now', 'herself... And'), ['herself . . . And']);
  assert.deepEqual(matched('herself . . . And now', 'herself … And'), ['herself . . . And']);
  assert.deepEqual(matched('Wait… then', 'Wait ... then'), ['Wait… then']);
});

test('whitespace runs match each other, including line breaks', () => {
  const text = 'She and Jack\nblow kisses to each other';
  assert.deepEqual(matched(text, 'She and Jack blow kisses'), ['She and Jack\nblow kisses']);
  assert.deepEqual(matched('a\u00A0 \tb', 'a b'), ['a\u00A0 \tb']);
  assert.deepEqual(matched('ab', 'a b'), []);
});

test('invisible characters are ignored and compatibility forms are normalized', () => {
  assert.deepEqual(matched('co\u00ADoperate', 'cooperate'), ['co\u00ADoperate']);
  assert.deepEqual(matched('a ﬁne day', 'fine'), ['ﬁne']);
  assert.equal(isBlankQuery('\u200B\u00AD'), true);
  assert.equal(isBlankQuery(' '), false);
});

test('case, ligature letters, and partial expansions are not folded', () => {
  assert.deepEqual(matched('Polite', 'polite'), []);
  assert.deepEqual(matched('Cæsar', 'Caesar'), []);
  assert.deepEqual(matched('Cæsar', 'Cæsar'), ['Cæsar']);
  assert.deepEqual(matched('ﬁ', 'i'), [], 'a match must not split an expanded character');
  assert.deepEqual(findAll('aaaa', 'aa'), [{ from: 0, to: 2 }, { from: 2, to: 4 }]);
});

test('case-insensitive and whole-word options', () => {
  assert.deepEqual(matched('LADY BRACKNELL.\nLady Bracknell', 'Lady Bracknell'), ['Lady Bracknell']);
  assert.deepEqual(findAll('LADY BRACKNELL.\nLady Bracknell', 'lady bracknell', { caseSensitive: false })
    .map(({ from, to }) => [from, to]), [[0, 14], [16, 30]]);
  const text = 'to lose both looks like carelessness; close it';
  assert.deepEqual(findAll(text, 'lose').length, 2);
  assert.deepEqual(findAll(text, 'lose', { wholeWord: true }).map(({ from, to }) => text.slice(from, to)), ['lose']);
  assert.deepEqual(findAll('Bunburyist Bunbury', 'Bunbury', { wholeWord: true }).map(({ from }) => from), [11]);
  assert.deepEqual(findAll('a (quoted) word', '(quoted)', { wholeWord: true }).map(({ from }) => from), [2],
    'boundaries apply only at query ends that are word characters');
  assert.deepEqual(findAll('ÉCOLE école', 'école', { caseSensitive: false }).length, 2);
});

test('replacements keep the original form of shared whole words and insert only the change', () => {
  const kept = (matched: string, find: string, replace: string) => preserveUnchanged(matched, find, replace).text;
  assert.equal(kept('Oh! . . . by the\nway', 'Oh!... by the way', 'Oh!... by the road'), 'Oh! . . . by the\nroad');
  assert.equal(kept('Yes, sir.', 'Yes, sir.', 'Yes, sir!'), 'Yes, sir!');
  assert.equal(kept('it polite to', 'it polite to', 'it proper to'), 'it proper to', 'shared letters inside a word are not kept');
  assert.equal(kept('don’t know', "don't know", "don't really know"), 'don’t really know');
  assert.equal(kept('don’t know', "don't know", 'do not know'), 'do not know');
  assert.equal(kept('a--b', 'a--b', 'a—b'), 'a—b', 'a deliberate typography change is applied');
  assert.equal(kept('anything', 'other', 'x'), 'x', 'falls back to the replacement when the match does not align');
});

test('every non-ASCII character in the fixture is in the equivalence table or deliberately literal', () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
  const covered = characterClasses.map((entry) => entry.members).join('') + ignored + literal;
  const uncovered = new Set<string>();
  for (const file of walk(fixture)) {
    for (const char of readFileSync(file, 'utf8')) {
      if (char.codePointAt(0)! > 126 && !covered.includes(char)) uncovered.add(char);
    }
  }
  assert.deepEqual([...uncovered].map((char) => `U+${char.codePointAt(0)!.toString(16).toUpperCase()}`), [],
    'Add new characters to a class in textmatch.ts, or to `literal` if they should match only themselves.');
});
