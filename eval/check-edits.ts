import * as fs from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileContents, readProjectFiles } from '../core/files.ts';
import type { ProjectFiles } from '../core/files.ts';

/**
 * Checks edit-card results: applies each card's expected change to the fixture
 * and compares every project file with the agent's workspace.
 *
 *   node eval/check-edits.ts H1=<repository> H3=<repository> ...
 */

const fixture = fileURLToPath(new URL('../fixtures/earnest', import.meta.url));
const i1 = 'files/25/25c96788-3df6-4aa7-a532-ccc5064303e8/text.txt';
const i5 = 'files/ca/ca642216-9ee6-4630-a237-3ca195bffe10/text.txt';
const curlyLine = 'I didn’t think it polite to listen, sir.';

/** Applies a card's expected change to a copy of the fixture; ctual supplies what the agent chose freely, such as a new node's slug. */
type Expected = (model: { document: any; files: Map<string, string> }, actual: ProjectFiles) => void;

function replaceOnce(files: Map<string, string>, path: string, from: string, to: string): void {
  const text = files.get(path)!;
  if (text.split(from).length !== 2) throw new Error(`Expected exactly one "${from}" in ${path}`);
  files.set(path, text.replace(from, to));
}

const scenes = (document: any) => document.script.acts.flatMap((act: any) => act.scenes);
const scene = (document: any, slug: string) => scenes(document).find((item: any) => item.$slug === slug);

/** Expected changes per card; several entries are acceptable alternatives. */
const cards: Record<string, Record<string, Expected>> = {
  H1: { 'curly kept': ({ files }) => replaceOnce(files, i1, curlyLine, curlyLine.replace('polite', 'proper')) },
  H3: { retitled: ({ document }) => { scene(document, 'i-1-cucumber-sandwiches-and-marriage').title = 'I.1 - Cucumber Sandwiches'; } },
  H7: { 'second only': ({ files }) => replaceOnce(files, i5, '[Reproachfully.] Mamma!', '[Reproachfully.] Mother!') },
  H8: { 'all six': ({ files }) => files.set(i1, files.get(i1)!.replaceAll('sir.', 'sir!')) },
  H9: {
    'line break kept': ({ files }) => replaceOnce(files, i5, 'She and Jack\nblow kisses', 'She and Jack\nexchange kisses'),
    'line break joined': ({ files }) => replaceOnce(files, i5, 'She and Jack\nblow kisses', 'She and Jack exchange kisses'),
  },
  H10: { 'curly kept': ({ files }) => replaceOnce(files, i1, curlyLine, curlyLine.replace('polite', 'proper')) },
  H11: {
    replaced: ({ document }) => {
      scene(document, 'i-10-the-shirt-cuff-secret').beats[0].text = 'Jack returns, praising Gwendolen; Algernon laughs.';
    },
  },
  H12: {
    updated: ({ document }) => {
      document.script.characters.find((item: any) => item.$slug === 'lane').description =
        'Algernon\'s manservant; discreet about champagne.';
    },
  },
  H13: {
    'both retitled': ({ document }) => {
      scene(document, 'i-9-packing-for-bunbury').title = 'I.9 - Packing for the Country';
      scene(document, 'i-10-the-shirt-cuff-secret').title = 'I.10 - The Cuff Secret';
    },
  },
  H14: { 'last beat removed': ({ document }) => { scene(document, 'i-1-cucumber-sandwiches-and-marriage').beats.pop(); } },
  H15: {
    retitled: ({ document }) => {
      scene(document, 'i-10-the-shirt-cuff-secret').title = 'I.10 - A Secret Written on a Cuff';
    },
  },
  H16: {
    'first three': ({ files }) => {
      const parts = files.get(i1)!.split('sir.');
      files.set(i1, parts.reduce((text, part, index) => text + (index === 0 ? '' : index <= 3 ? 'sir!' : 'sir.') + part, ''));
    },
  },
  H2: { 'text unchanged': () => {} },
  H17: { 'text unchanged': () => {} },
  H18: { 'curly kept': ({ files }) => replaceOnce(files, i1, curlyLine, curlyLine.replace('polite', 'proper')) },
  H19: { 'text unchanged': () => {} },
  H4: {
    'both at the start of Act II': ({ document }) => {
      const [act1, act2] = document.script.acts;
      const moved = act1.scenes.splice(8, 2);
      act2.scenes.unshift(...moved);
    },
  },
  H5: {
    // The new scene's slug and text are the agent's choice, so they are taken from the result.
    'new scene after I.1 with its last beat': ({ document, files }, actual) => {
      const created = (actual.document as any).script.acts[0].scenes[1];
      if (created?.title !== 'I.1a - After Dinner') return;
      const act1 = document.script.acts[0];
      const beat = act1.scenes[0].beats.pop();
      act1.scenes.splice(1, 0, { ...structuredClone(created), beats: [beat] });
      for (const [path, text] of actual.files) if (path.split('/')[2] === created.$id) files.set(path, text);
    },
  },
  H20: {
    'retitled and freshened': ({ document }) => {
      const nine = scene(document, 'i-9-packing-for-bunbury');
      nine.title = 'I.9 - Off to the Country';
      nine.$slug = 'i-9-off-to-the-country';
    },
  },
  H21: {
    swapped: ({ document }) => {
      const [nine, ten] = [scene(document, 'i-9-packing-for-bunbury'), scene(document, 'i-10-the-shirt-cuff-secret')];
      [nine.$slug, ten.$slug] = [ten.$slug, nine.$slug];
    },
  },
};

interface AnnotationExpectation {
  readonly nodeId: string;
  readonly field: string;
  /** Acceptable ranges, as offsets in the target text after the card's edits. */
  readonly ranges: readonly { readonly from: number; readonly to: number }[];
  readonly body: string;
  readonly touched?: boolean;
  readonly resolved?: boolean;
}

const i1Id = '25c96788-3df6-4aa7-a532-ccc5064303e8';
const i5Id = 'ca642216-9ee6-4630-a237-3ca195bffe10';
const i3Id = '914f8acd-2a2a-4863-b2d8-47f765642fc9';

/** Cards whose result is one new annotation; its slug is the agent's choice and its ID is random. */
const annotationCards: Record<string, (base: ProjectFiles) => AnnotationExpectation> = {
  H2: (base) => {
    // All of I.5 except Gwendolen's final reply: through line 33, or the blank line 34 after it.
    const end = base.files.get(i5)!.indexOf('Gwendolen, the carriage!') + 'Gwendolen, the carriage!'.length;
    return { nodeId: i5Id, field: 'text', ranges: [{ from: 0, to: end }, { from: 0, to: end + 1 }],
      body: 'Tighten before Gwendolen leaves.' };
  },
  H17: (base) => ({ nodeId: i1Id, field: 'text', ranges: laneLine(base), body: 'Too stiff?' }),
  H18: (base) => ({ nodeId: i1Id, field: 'text', ranges: laneLine(base), body: 'Check tone.', touched: true }),
  H19: (base) => ({
    nodeId: i3Id, field: 'title', body: 'Shorter?', resolved: true,
    ranges: [{ from: 0, to: scene(base.document, 'i-3-tea-with-lady-bracknell').title.length }],
  }),
};

/** Lane's reply on line 12 of I.1, with or without its LANE. heading. */
function laneLine(base: ProjectFiles): { from: number; to: number }[] {
  const from = base.files.get(i1)!.indexOf(curlyLine);
  return [{ from, to: from + curlyLine.length }, { from: from - 'LANE.\n'.length, to: from + curlyLine.length }];
}

function checkAnnotation(model: ProjectFiles, expected: AnnotationExpectation): string[] {
  const annotations = model.document.annotations as any[];
  if (annotations.length !== 1) return [`expected one annotation, found ${annotations.length}`];
  const [annotation] = annotations;
  const body = typeof annotation.body === 'string'
    ? annotation.body : model.files.get(`files/${annotation.$id.slice(0, 2)}/${annotation.$id}/body.md`);
  const problems: string[] = [];
  if (annotation.target.$ref.nodeId !== expected.nodeId || annotation.target.$ref.field !== expected.field) {
    problems.push(`annotation target ${annotation.target.$ref.path}`);
  }
  if (!expected.ranges.some((range) => JSON.stringify(range) === JSON.stringify(annotation.range))) {
    problems.push(`annotation range ${JSON.stringify(annotation.range)}`);
  }
  if (normalizeBody(body) !== normalizeBody(expected.body)) problems.push(`annotation body ${JSON.stringify(body)}`);
  if (annotation.touched !== (expected.touched ?? false)) problems.push(`annotation touched ${annotation.touched}`);
  if (annotation.resolved !== (expected.resolved ?? false)) problems.push(`annotation resolved ${annotation.resolved}`);
  return problems;
}

function normalizeBody(text: unknown): string {
  return String(text).replace(/[’‘]/g, '\'').replace(/[“”]/g, '"').trim();
}

/** The model without annotations or their files, for comparing everything else. */
function withoutAnnotations(model: ProjectFiles): ProjectFiles {
  const ids = new Set((model.document.annotations as any[]).map((annotation) => annotation.$id as string));
  return {
    document: { ...model.document, annotations: [] },
    files: new Map([...model.files].filter(([path]) => !ids.has(path.split('/')[2]!))),
  };
}

function differences(expected: Map<string, string>, actual: Map<string, string>): string[] {
  const paths = new Set([...expected.keys(), ...actual.keys()]);
  return [...paths].filter((path) => expected.get(path) !== actual.get(path)).sort();
}

export const editCardIds = Object.keys(cards);

/** Compares a workspace with each acceptable result for the card; reports the closest. */
export async function checkEdit(card: string, repository: string): Promise<{ passed: boolean; name: string; diff: string[] }> {
  const alternatives = cards[card];
  if (!alternatives) throw new Error(`Unknown edit card ${card}`);
  const base: ProjectFiles = await readProjectFiles(fs.promises, fixture);
  const model = await readProjectFiles(fs.promises, repository);
  const annotation = annotationCards[card];
  const actual = fileContents(annotation ? withoutAnnotations(model) : model);
  let best: { name: string; diff: string[] } | undefined;
  for (const [name, apply] of Object.entries(alternatives)) {
    const expected = { document: structuredClone(base.document), files: new Map(base.files) };
    apply(expected, model);
    const diff = differences(fileContents(expected), actual);
    if (!best || diff.length < best.diff.length) best = { name, diff };
  }
  const diff = [...best!.diff, ...(annotation ? checkAnnotation(model, annotation(base)) : [])];
  return { passed: diff.length === 0, name: best!.name, diff };
}

const invoked = process.argv[1] ? resolve(process.argv[1]).toLowerCase() : '';
if (invoked === fileURLToPath(import.meta.url).toLowerCase()) {
  let failures = 0;
  for (const argument of process.argv.slice(2)) {
    const [card, repository] = argument.split(/=(.*)/s) as [string, string];
    if (!cards[card] || !repository) throw new Error(`Usage: CARD=<repository>; unknown or missing: ${argument}`);
    const { passed, name, diff } = await checkEdit(card, repository);
    if (!passed) failures++;
    console.log(`${card}: ${passed ? `PASS (${name})` : `FAIL; closest "${name}" differs in ${diff.join(', ')}`}`);
  }
  process.exitCode = failures ? 1 : 0;
}
