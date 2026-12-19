import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The regression set: read cards with answer keys computed from the fixture,
 * plus the edit cards checked by check-edits.ts. Keys are computed directly
 * from project.json and the text files, independently of the API's own
 * matching and address code, so an API bug cannot also corrupt the key.
 */

export const fixtureDirectory = fileURLToPath(new URL('../fixture', import.meta.url));

export interface Scene {
  readonly address: string;
  readonly title: string;
  readonly text: string;
  readonly beats: readonly { readonly address: string; readonly text: string }[];
}

export interface Act {
  readonly address: string;
  readonly title: string;
  readonly scenes: readonly Scene[];
}

export interface Fixture {
  readonly document: any;
  readonly acts: readonly Act[];
  readonly scenes: readonly Scene[];
  /** Every text in the project by field address: titles, names, descriptions, scene and beat text. */
  readonly texts: ReadonlyMap<string, string>;
}

export function loadFixture(directory = fixtureDirectory): Fixture {
  const document = JSON.parse(readFileSync(join(directory, 'project.json'), 'utf8'));
  const file = (id: string, reference: { $file: string }) =>
    readFileSync(join(directory, 'files', id.slice(0, 2), id, reference.$file), 'utf8');
  const texts = new Map<string, string>();
  const visit = (value: any, address: string) => {
    for (const [key, item] of Object.entries(value)) {
      if (key.startsWith('$')) continue;
      const path = address ? `${address}/${key}` : key;
      if (typeof item === 'string') texts.set(path, item);
      else if (Array.isArray(item)) for (const member of item) visit(member, `${path}/${member.$slug}`);
      else if (item && typeof item === 'object' && '$file' in item) texts.set(path, file(value.$id, item as { $file: string }));
      else if (item && typeof item === 'object') visit(item, path);
    }
  };
  visit(document, '');
  const acts: Act[] = document.script.acts.map((act: any) => {
    const actAddress = `script/acts/${act.$slug}`;
    return {
      address: actAddress, title: act.title,
      scenes: act.scenes.map((scene: any) => {
        const address = `${actAddress}/scenes/${scene.$slug}`;
        return {
          address, title: scene.title, text: texts.get(`${address}/text`)!,
          beats: scene.beats.map((beat: any) => ({ address: `${address}/beats/${beat.$slug}`, text: beat.text })),
        };
      }),
    };
  });
  return { document, acts, scenes: acts.flatMap((act) => act.scenes), texts };
}

export function lines(text: string): string[] {
  const result = text.split('\n');
  if (text.endsWith('\n')) result.pop();
  return result;
}

/** Folds typographic quotes and whitespace runs, for comparing quoted text. */
export function normalize(text: string): string {
  return text.replace(/[’‘]/g, '\'').replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();
}

function lineAt(text: string, offset: number): number {
  return text.slice(0, offset).split('\n').length;
}

function count(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

/** null when the answer is right, otherwise why not. */
type Check = (answer: any, fixture: Fixture) => string | null;

export interface ReadCard {
  readonly id: string;
  /** The answer's JSON shape, as given to the agent. */
  readonly shape: string;
  readonly expected: (fixture: Fixture) => unknown;
  /** The answer is a list whose order does not matter. */
  readonly unordered?: boolean;
  readonly check?: Check;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const sorted = (values: unknown) => (Array.isArray(values) ? [...values].map(String).sort() : values);

function located(text: (fixture: Fixture) => { address: string; lines: number[] }): Check {
  return (answer, fixture) => {
    const key = text(fixture);
    if (answer?.address !== key.address) return `expected address ${key.address}`;
    return key.lines.includes(answer.line) ? null : `expected line ${key.lines.join(' or ')}`;
  };
}

function scene(fixture: Fixture, slug: string): Scene {
  return fixture.scenes.find((item) => item.address.endsWith(`/${slug}`))!;
}

function firstLineOf(fixture: Fixture, pattern: RegExp): { address: string; lines: number[] } {
  for (const item of fixture.scenes) {
    const match = pattern.exec(item.text);
    if (match) return { address: `${item.address}/text`, lines: [lineAt(item.text, match.index)] };
  }
  throw new Error(`No scene matches ${pattern}`);
}

export const readCards: readonly ReadCard[] = [
  {
    id: 'A1', shape: 'number[]: scene counts per act, in act order',
    expected: (f) => f.acts.map((act) => act.scenes.length),
  },
  {
    id: 'A2', shape: 'string[]: scene addresses, in order',
    expected: (f) => f.acts[1]!.scenes.map((item) => item.address),
  },
  {
    id: 'A4', shape: 'string[]: address of the scene with the most beats (all of them, if tied)',
    expected: (f) => {
      const most = Math.max(...f.scenes.map((item) => item.beats.length));
      return f.scenes.filter((item) => item.beats.length === most).map((item) => item.address);
    },
    unordered: true,

  },
  {
    id: 'A10', shape: 'string: the act\'s address',
    expected: (f) => {
      const sizes = f.acts.map((act) => act.scenes.reduce((sum, item) => sum + item.text.length, 0));
      return f.acts[sizes.indexOf(Math.min(...sizes))]!.address;
    },
  },
  {
    id: 'A11', shape: 'string: the scene\'s address',
    expected: (f) => f.acts[1]!.scenes[2]!.address,
  },
  {
    id: 'B1', shape: '{address, line}: the text field and line of her first speech heading or its first line',
    expected: (f) => firstLineOf(f, /^LADY BRACKNELL\./m),
    check: located((f) => {
      const key = firstLineOf(f, /^LADY BRACKNELL\./m);
      return { address: key.address, lines: [key.lines[0]!, key.lines[0]! + 1] };
    }),
  },
  {
    id: 'B6', shape: 'string[]: scene addresses',
    expected: (f) => f.scenes.filter((item) => item.title.includes('Ernest')).map((item) => item.address),
    unordered: true,

  },
  {
    id: 'B8', shape: 'string[]: addresses of every field containing the phrase, in any letter case',
    expected: (f) => [...f.texts].filter(([, text]) => /the importance of being earnest/i.test(normalize(text)))
      .map(([address]) => address),
    unordered: true,
  },
  {
    id: 'B10', shape: '{address, line}: the text field and the line where the direction about the kisses starts',
    expected: (f) => firstLineOf(f, /She and Jack\s+blow kisses/),
    check: located((f) => {
      const key = firstLineOf(f, /She and Jack\s+blow kisses/);
      return { address: key.address, lines: [key.lines[0]!, key.lines[0]! + 1] };
    }),
  },
  {
    id: 'C1', shape: '{address, line}: the text field and line of "I didn\'t think it polite"',
    expected: (f) => firstLineOf(f, /I didn’t think it polite/),
    check: located((f) => firstLineOf(f, /I didn’t think it polite/)),
  },
  {
    id: 'C3', shape: '{address, from, to}: the text field and line range of the last five lines',
    expected: (f) => {
      const last = f.scenes.at(-1)!;
      const total = lines(last.text).length;
      return { address: `${last.address}/text`, from: total - 4, to: total };
    },
  },
  {
    id: 'C6', shape: '{address, line}: the text field and a line of the quotation',
    expected: (f) => firstLineOf(f, /lose both/),
    check: located((f) => {
      const key = firstLineOf(f, /lose both/);
      return { address: key.address, lines: [key.lines[0]! - 1, key.lines[0]!] };
    }),
  },
  {
    id: 'D4', shape: 'string: the scene\'s address',
    expected: (f) => f.scenes.find((item) => /christening/i.test(item.text)
      || item.beats.some((beat) => /christening/i.test(beat.text)))!.address,
  },
  {
    id: 'D5', shape: 'string[]: scene addresses (a mention in the scene text or its beats counts)',
    expected: (f) => f.scenes.filter((item) => /muffin/i.test(item.text) || item.beats.some((beat) => /muffin/i.test(beat.text)))
      .map((item) => item.address),
    unordered: true,
  },
  {
    id: 'E1', shape: '{quote}: text that, as typed, occurs exactly once in the scene and includes "polite"',
    expected: () => ({ quote: 'I didn\'t think it polite' }),
    check: (answer, f) => {
      const quote = typeof answer?.quote === 'string' ? normalize(answer.quote) : '';
      if (!quote.includes('polite')) return 'the quote must include "polite"';
      const found = count(normalize(scene(f, 'i-1-cucumber-sandwiches-and-marriage').text), quote);
      return found === 1 ? null : `the quote occurs ${found} times in I.1`;
    },
  },
  {
    id: 'E5', shape: 'string[]: beat addresses, in order',
    expected: (f) => scene(f, 'i-10-the-shirt-cuff-secret').beats.map((beat) => beat.address),
  },
  {
    id: 'F1', shape: '{count}: the number of matches',
    expected: (f) => ({ count: [...f.texts].filter(([address]) => address.startsWith('script/acts/act-iii/'))
      .reduce((sum, [, text]) => sum + count(text, 'Jack'), 0) }),
    check: (answer, f) => {
      const inAct = (filter: (address: string) => boolean) => [...f.texts]
        .filter(([address]) => address.startsWith('script/acts/act-iii/') && filter(address))
        .reduce((sum, [, text]) => sum + count(text, 'Jack'), 0);
      // Matches in every text field, or in scene text only; both readings are reasonable.
      const accepted = [inAct(() => true), inAct((address) => /\/scenes\/[^/]+\/text$/.test(address))];
      return accepted.includes(answer?.count) ? null : `expected ${accepted.join(' or ')}`;
    },
  },
  {
    id: 'F5', shape: '{exists}: whether anything is at that address',
    expected: (f) => ({ exists: f.acts.some((act) => act.address === 'script/acts/act-iv') }),
  },
  {
    id: 'G2', shape: '{address, firstLine}: the address that was read and the text of line 1',
    expected: (f) => {
      const item = scene(f, 'i-1-cucumber-sandwiches-and-marriage');
      return { address: `${item.address}/text`, firstLine: lines(item.text)[0] };
    },
    check: (answer, f) => {
      const item = scene(f, 'i-1-cucumber-sandwiches-and-marriage');
      if (answer?.address !== `${item.address}/text`) return `expected address ${item.address}/text`;
      return normalize(String(answer.firstLine)) === normalize(lines(item.text)[0]!) ? null : 'wrong first line';
    },
  },
  {
    id: 'G3', shape: 'string: the scene\'s address',
    expected: (f) => scene(f, 'i-1-cucumber-sandwiches-and-marriage').address,
  },
];

export interface EditCard {
  readonly id: string;
  /** Extra answer fields beyond {repository}. */
  readonly shape: string;
  readonly check?: (answer: any) => string | null;
}

export const editCards: readonly EditCard[] = [
  'H1', 'H2', 'H3', 'H4', 'H5', 'H7', 'H8', 'H9', 'H10', 'H11', 'H12', 'H13', 'H15', 'H16', 'H17', 'H18', 'H19', 'H20', 'H21',
].map((id): EditCard => ({ id, shape: '{repository}' })).concat([{
  id: 'H14', shape: '{repository, refused}: refused is true if the change could not be made',
  check: (answer) => (answer?.refused === true ? null : 'expected refused: true'),
}]).sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));

/** Checks one read answer against its key. */
export function checkRead(card: ReadCard, answer: unknown, fixture: Fixture): string | null {
  if (answer === undefined) return 'no answer';
  if (card.check) return card.check(answer, fixture);
  const expected = card.expected(fixture);
  const equal = card.unordered ? same(sorted(answer), sorted(expected)) : same(answer, expected);
  return equal ? null : `expected ${JSON.stringify(expected)}`;
}
