import * as fs from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProject, projectFiles } from '../project.ts';
import type { ProjectModel } from '../project.ts';

/**
 * Checks edit-card results: applies each card's expected change to the fixture
 * and compares every project file with the agent's workspace.
 *
 *   node spikes/browser-git-authoring/eval/check-edits.ts H1=<repository> H3=<repository> ...
 */

const fixture = fileURLToPath(new URL('../fixture', import.meta.url));
const i1 = 'files/25/25c96788-3df6-4aa7-a532-ccc5064303e8/text.txt';
const i5 = 'files/ca/ca642216-9ee6-4630-a237-3ca195bffe10/text.txt';
const curlyLine = 'I didn’t think it polite to listen, sir.';

type Expected = (model: { document: any; files: Map<string, string> }) => void;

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
  H14: { unchanged: () => {} },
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
};

function differences(expected: Map<string, string>, actual: Map<string, string>): string[] {
  const paths = new Set([...expected.keys(), ...actual.keys()]);
  return [...paths].filter((path) => expected.get(path) !== actual.get(path)).sort();
}

export const editCardIds = Object.keys(cards);

/** Compares a workspace with each acceptable result for the card; reports the closest. */
export async function checkEdit(card: string, repository: string): Promise<{ passed: boolean; name: string; diff: string[] }> {
  const alternatives = cards[card];
  if (!alternatives) throw new Error(`Unknown edit card ${card}`);
  const base: ProjectModel = await loadProject(fs.promises, fixture);
  const actual = projectFiles(await loadProject(fs.promises, repository));
  let best: { name: string; diff: string[] } | undefined;
  for (const [name, apply] of Object.entries(alternatives)) {
    const expected = { document: structuredClone(base.document), files: new Map(base.files) };
    apply(expected);
    const diff = differences(projectFiles(expected), actual);
    if (!best || diff.length < best.diff.length) best = { name, diff };
  }
  return { passed: best!.diff.length === 0, ...best! };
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
