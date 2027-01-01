import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diff } from '@codemirror/merge';
import { compareProjects, textDiff } from './changes.ts';
import { clusters, cutAfter, cutBefore, isValidText, splitsPair } from './characters.ts';
import { projectFormat } from './project.ts';
import type { ProjectModel, Schema } from './project.ts';
import { ProjectSession } from './session.ts';
import { excerpt, findAll, preserveUnchanged } from './textmatch.ts';
import { mergeText, visibleChanges } from './textmerge.ts';

/**
 * Characters behave by kind, not one by one, so these try every short combination of
 * the kinds that Unicode's rules for clusters tell apart (UAX #29), instead of random text.
 */
const kinds = {
  letter: 'a', space: ' ', quote: '’', accent: '\u0301', 'zero-width joiner': '\u200D', 'emoji form': '\uFE0F',
  emoji: '🎭', 'emoji with the same first half': '🎪', person: '👩', 'skin tone': '🏽',
  'half of a flag': '🇺', 'Hangul start': '\u1100', 'Hangul middle': '\u1161', 'Hindi letter': 'क', 'Hindi joiner': '\u094D',
};

function combinations(parts: readonly string[], most: number): string[] {
  const all = [''];
  for (let from = 0, length = 1; length <= most; length++) {
    const to = all.length;
    for (; from < to; from++) for (const part of parts) all.push(all[from]! + part);
  }
  return all;
}
const short = combinations(Object.values(kinds), 2);
const long = combinations(Object.values(kinds), 3);

const segmenter = new Intl.Segmenter('und', { granularity: 'grapheme' });
/** Every place where a text may be cut, straight from the standard's rules. */
const cuts = (text: string) => new Set([...segmenter.segment(text)].map(({ index }) => index).concat(0, text.length));
const positions = (text: string) => Array.from({ length: text.length + 1 }, (_, at) => at);

test('plain characters never join a neighbor, so they can skip the segmenter', () => {
  const plain = [...positions(' '.repeat(0x2FF)), ...Array.from({ length: 0x18 }, (_, index) => 0x2010 + index)].map((code) => String.fromCharCode(code));
  for (const character of plain) {
    // A character that does not join a letter on either side joins nothing plain. Only \r\n is special.
    for (const text of [`a${character}`, `${character}a`]) assert.equal([...segmenter.segment(text)].length, 2, JSON.stringify(text));
  }
  for (const text of ['a\r\nb', '\r\r\n\n', 'I’m “here” – now…']) {
    assert.deepEqual(clusters(text), [...segmenter.segment(text)].map(({ segment }) => segment));
    for (const at of positions(text)) assert.equal(cutBefore(text, at) === at, cuts(text).has(at), JSON.stringify([text, at]));
  }
});

test('a cut goes to the nearest place between clusters', () => {
  for (const text of long) {
    const allowed = [...cuts(text)];
    assert.equal(clusters(text).join(''), text);
    for (const at of positions(text)) {
      assert.equal(cutBefore(text, at), Math.max(...allowed.filter((cut) => cut <= at)));
      assert.equal(cutAfter(text, at), Math.min(...allowed.filter((cut) => cut >= at)));
      if (splitsPair(text, at)) assert(!allowed.includes(at));
    }
  }
  assert.deepEqual([cutBefore('ab', -3), cutAfter('ab', -3), cutBefore('ab', 9), cutAfter('ab', 9)], [0, 0, 2, 2]);
});

test('valid text has whole characters, one kind of line break, and nothing that Postgres refuses', () => {
  for (const text of [...long, 'a\nb\t', '�']) assert(isValidText(text), JSON.stringify(text));
  for (const text of ['a\r\nb', 'a\rb', 'a\0b', '🎭'.slice(0, 1), '🎭'.slice(1), `a${'🎪'.slice(1)}b`]) assert(!isValidText(text), JSON.stringify(text));
});

test('the diff library keeps surrogate pairs whole, which all of our offsets rely on', () => {
  for (const a of short) for (const b of short) {
    for (const { fromA, toA, fromB, toB } of diff(a, b)) {
      assert(!splitsPair(a, fromA) && !splitsPair(a, toA) && !splitsPair(b, fromB) && !splitsPair(b, toB), JSON.stringify([a, b]));
    }
  }
});

test('what is shown of a change never starts or ends inside a character', () => {
  const whole = (from: string, part: string, all: string) => {
    const at = cuts(all);
    assert(positions(all).some((start) => all.startsWith(part, start) && at.has(start) && at.has(start + part.length)), `${from}: ${JSON.stringify([part, all])}`);
  };
  for (const a of short) for (const b of short) {
    const [old, now] = [`${a}👩🏽${a}x${a}`, `${a}👩🏽${b}x${a}`];
    for (const around of [1, 2, 3]) {
      for (const change of visibleChanges(old, now, around)) {
        for (const part of [change.before, change.removed, change.after]) whole('visible', part, old);
        whole('visible', change.added, now);
      }
    }
    for (const change of textDiff(old, now).words) {
      for (const part of [change.before, change.removed, change.after]) whole('words', part, old);
      whole('words', change.added, now);
    }
  }
  // Around the length where the words on each side of a change are cut off.
  for (const a of short) for (const length of [25, 26, 27, 28]) {
    const padding = 'x'.repeat(length);
    const old = `a${a}${padding} old ${padding}${a}a`;
    for (const { before, after } of textDiff(old, old.replace(' old ', ' new ')).words) { whole('context', before, old); whole('context', after, old); }
  }
});

test('previews are cut between characters', () => {
  const beat = (id: string, text: string) => ({ $id: crypto.randomUUID(), $slug: id, text: { $text: id } as unknown, words: text });
  const beats = [77, 78, 79, 80].map((length) => beat(`after-${length}`, `${'x'.repeat(length)}👩🏽 and then a good deal more, so that it is too long to show in full, whatever the limit is. ${'y'.repeat(200)}`));
  const model = (members: typeof beats): ProjectModel => ({
    document: { $format: projectFormat, $id: '25c96788-3df6-4aa7-a532-ccc5064303e8', beats: members.map(({ words: _, ...node }) => node) },
    texts: new Map(members.map(({ $slug, words }) => [$slug, words])),
  });
  const schema: Schema = { root: 'draft', types: { draft: { beats: { kind: 'collection', type: 'beat' } }, beat: { text: { kind: 'text' } } } };
  const outline: any = new ProjectSession(model(beats), schema).outline({ address: 'beats' });
  const added: any = compareProjects(model([]), model(beats), schema);
  for (const shown of [outline.entries, added]) {
    assert.deepEqual(shown.map(({ preview }: any) => preview),
      [`${'x'.repeat(77)}…`, `${'x'.repeat(78)}…`, `${'x'.repeat(79)}…`, `${'x'.repeat(80)}…`]);
  }
});

test('search matches whole characters only, and shows whole characters around them', () => {
  for (const text of long) for (const query of Object.values(kinds)) {
    for (const match of findAll(`${text}a${text}`, query)) {
      const all = `${text}a${text}`;
      const at = cuts(all);
      assert(at.has(match.from) && at.has(match.to), JSON.stringify([all, query, match]));
      for (const chars of [1, 2, 3]) {
        const { before, after } = excerpt(all, match, chars);
        assert(at.has(match.from - before.length) && at.has(match.to + after.length), JSON.stringify([all, match, chars]));
      }
    }
  }
});

test('search finds a letter with an accent however it is stored, but not the letter alone', () => {
  for (const word of ['café', 'Zoë', 'naïve', 'Ångström', 'Việt', '각']) {
    const [joined, apart] = [word.normalize('NFC'), word.normalize('NFD')];
    assert.notEqual(joined, apart);
    for (const [text, query] of [[joined, apart], [apart, joined]] as const) {
      assert.deepEqual(findAll(`(${text})`, query, { wholeWord: true }), [{ from: 1, to: 1 + text.length }]);
      assert.equal(findAll(text.toUpperCase(), query, { caseSensitive: false }).length, 1);
    }
  }
  for (const text of ['café', 'cafe\u0301']) assert.deepEqual(findAll(text, 'cafe'), []);
  assert.deepEqual(findAll('Zoe\u0308s', 's', { wholeWord: true }), [], 'an accent is part of a word');
  assert.deepEqual([findAll('I ❤️ tea', '❤').length, findAll('I ❤ tea', '❤️').length], [1, 1]);
});

test('search finds every character that Unicode can store in two ways, in either form', () => {
  let count = 0;
  for (let code = 0; code <= 0x10FFFF; code++) {
    const joined = String.fromCodePoint(code);
    const apart = joined.normalize('NFD');
    if (apart === joined) continue;
    count++;
    for (const [text, query] of [[joined, apart], [apart, joined]] as const) {
      assert.deepEqual(findAll(`x${text}y`, `x${query}y`), [{ from: 0, to: text.length + 2 }], `U+${code.toString(16)}`);
    }
  }
  assert(count > 13_000);
  assert.equal(findAll('a\u0323\u0302', 'a\u0302\u0323').length, 1, 'whichever accent comes first');
});

test('a replacement is exactly what was asked for, whatever it is made of', () => {
  for (const a of short) for (const b of short) {
    const [find, replace] = [`${a}x${a}`, `${a}x${b}`];
    assert.equal(preserveUnchanged(find, find, replace).text, replace, JSON.stringify([find, replace]));
  }
});

test('a merge of valid texts is valid, and never mixes the parts of two characters', () => {
  const parts = combinations(['a', ' ', '\u0301', '🎭', '🎪', '👩', '🏽', '🇺'], 2);
  for (const base of parts) for (const draft of parts) for (const incoming of parts) {
    const { text, conflicts, toDraft, toIncoming } = mergeText(base, draft, incoming);
    const where = () => JSON.stringify([base, draft, incoming, text]);
    assert(isValidText(text), where());
    for (const [side, changes] of [[draft, toDraft], [incoming, toIncoming]] as const) {
      const at = cuts(side);
      for (const { from, to, insert } of changes) assert(at.has(from) && at.has(to) && isValidText(insert), where());
    }
    for (const part of conflicts) for (const words of [part.base, part.draft, part.incoming]) assert(isValidText(words), where());
  }
});

test('additions that meet do not run together after an accent, or after a letter that is a surrogate pair', () => {
  for (const word of ['cafe\u0301', '𠮷', 'there']) {
    const { text, conflicts } = mergeText('She sat down ; then she rose, and left .', 'She sat down .', `She sat down ${word}; then she rose, and left ${word}.`);
    assert.deepEqual([text, conflicts], [`She sat down ${word} ${word}.`, []]);
  }
});
