import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// The core in Chromium, in a Web Worker on LightningFS (tests/browser/harness).

const scene = 'script/acts/act-i/scenes/i-1-cucumber-sandwiches-and-marriage';
const sceneFile = 'files/25/25c96788-3df6-4aa7-a532-ccc5064303e8/text.txt';
const journal = '.git/cold-open/journal.json';
const polite = 'I didn’t think it polite to listen, sir.';
const proper = 'I didn’t think it proper to listen, sir.';
const newTitle = 'I.1 - Cucumber Sandwiches';

/** A batch that writes both project.json (the title) and a text file. */
const twoFileEdit = [
  { op: 'retitle', node: scene, title: newTitle },
  { op: 'replaceText', field: `${scene}/text`, find: polite, replace: proper },
];

type Json = any;

async function call(page: Page, op: string, args: Record<string, unknown>): Promise<Json> {
  return page.evaluate(([op, args]) => (globalThis as Json).harness.call(op, args), [op, args] as const);
}

async function harness(page: Page): Promise<void> {
  await page.goto('/');
  await page.waitForFunction(() => 'harness' in globalThis);
}

/** What storage holds, read without replaying: the journal, the I.1 title in project.json, and whether its text changed. */
async function stored(page: Page, name: string) {
  const files = await call(page, 'inspect', { name, paths: [journal, 'project.json', sceneFile] });
  let title: string;
  try {
    title = JSON.parse(files['project.json']).script.acts[0].scenes[0].title;
  } catch {
    title = `unreadable project.json: ${String(files['project.json']).slice(0, 40)}`;
  }
  const text = files[sceneFile] === null ? 'missing' : files[sceneFile].includes(proper) ? 'new' : 'old';
  return { journal: files[journal] !== null, title: title === newTitle ? 'new' : title.startsWith('unreadable') ? title : 'old', text };
}

test('the core reads, edits, and commits in a worker on LightningFS, and the edit survives a reload', async ({ page }) => {
  const name = `core-${randomUUID()}`;
  await harness(page);
  expect((await call(page, 'create', { name })).files).toBe(32);
  await call(page, 'flush', { name });
  await call(page, 'open', { name });
  expect((await call(page, 'invoke', { name, tool: 'outline', args: { address: 'script/acts' } })).entries).toHaveLength(3);
  expect((await call(page, 'invoke', { name, tool: 'search', args: { query: 'polite', scope: scene } })).matches).toHaveLength(1);

  const edited = await call(page, 'invoke', { name, tool: 'edit', args: { operations: [twoFileEdit[1]] } });
  expect(edited.error).toBeUndefined();
  expect(edited.changes[0].words.map((word: Json) => [word.removed, word.added])).toEqual([['polite', 'proper']]);
  const committed = await call(page, 'invoke', { name, tool: 'commit', args: { summary: 'Proper' } });
  expect(committed.commit).toMatch(/^[0-9a-f]{40}$/);
  await call(page, 'flush', { name });

  await page.reload();
  await page.waitForFunction(() => 'harness' in globalThis);
  await call(page, 'open', { name });
  const read = await call(page, 'invoke', { name, tool: 'read', args: { address: `${scene}/text`, lines: { from: 12, to: 12 } } });
  expect(read.lines).toEqual([[12, proper]]);
  expect((await call(page, 'invoke', { name, tool: 'history', args: {} })).commits.map((commit: Json) => commit.summary))
    .toEqual(['Proper', 'Initialize canonical Earnest fixture']);
  expect((await call(page, 'invoke', { name, tool: 'status', args: {} })).uncommitted).toBe(0);
});

test('annotation text versions match Node\'s SHA-256', async ({ page }) => {
  await harness(page);
  const texts = ['', polite, 'line one\nline two', 'émigré — 😀'];
  const expected = texts.map((text) => `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`);
  expect(await call(page, 'hash', { texts, name: '' })).toEqual(expected);
});

test('the journal recovers a crashed batch on LightningFS: published batches complete, unpublished ones vanish', async ({ page }) => {
  await harness(page);
  for (const [crashAt, expected] of [[`applied:${sceneFile}`, 'new'], ['written', 'old']] as const) {
    const name = `crash-${randomUUID()}`;
    await call(page, 'create', { name });
    await call(page, 'open', { name, crashAt });
    expect((await call(page, 'crashedEdit', { name, operations: twoFileEdit })).message).toBe(`crash at ${crashAt}`);
    if (expected === 'new') expect(await stored(page, name)).toEqual({ journal: true, title: 'old', text: 'new' });

    await call(page, 'open', { name });
    expect(await stored(page, name), crashAt).toEqual({ journal: false, title: expected, text: expected });
  }
});

for (const wait of [0, 1500]) {
  test(`closing the page ${wait ? `${wait} ms` : 'immediately'} after an edit leaves the old or the new project, never a mix`, async ({ context }) => {
    const name = `close-${randomUUID()}`;
    const first = await context.newPage();
    await harness(first);
    await call(first, 'create', { name });
    await first.waitForTimeout(1500); // let the fixture repository settle in IndexedDB
    await call(first, 'open', { name });
    const edited = await call(first, 'invoke', { name, tool: 'edit', args: { operations: twoFileEdit } });
    expect(edited.error).toBeUndefined();
    if (wait) await first.waitForTimeout(wait);
    await first.close({ runBeforeUnload: false });

    const second = await context.newPage();
    await harness(second);
    const before = await stored(second, name);
    test.info().annotations.push({ type: 'stored before reopening', description: JSON.stringify(before) });
    let after: unknown;
    try {
      await call(second, 'open', { name });
      after = await stored(second, name);
    } catch (error) {
      after = `could not open: ${(error as Error).message}`;
    }
    test.info().annotations.push({ type: 'after reopening', description: JSON.stringify(after) });
    console.log(`wait ${wait} ms: stored ${JSON.stringify(before)}; after reopening ${JSON.stringify(after)}`);
    expect([{ journal: false, title: 'old', text: 'old' }, { journal: false, title: 'new', text: 'new' }]).toContainEqual(after);
    if (wait) expect(after).toEqual({ journal: false, title: 'new', text: 'new' });
  });
}

test('closing the page immediately after a batch that deletes a file', async ({ context }) => {
  // Known failure, kept as evidence: LightningFS deletes a file's data at once but saves its folder
  // tree up to 500 ms later, so the old tree still lists the file with no data, and the loader reads
  // it as empty text. Fixed when the journal flushes the tree at its commit points.
  test.fail(true, 'LightningFS deletes data before saving the tree that lists it');
  const deleted = 'files/7f/7f0e0c9e-eafb-4feb-ab56-037f38041435/text.txt';
  const original = readFileSync(new URL(`../../fixtures/earnest/${deleted}`, import.meta.url), 'utf8');
  for (let attempt = 1; attempt <= 5; attempt++) {
    const name = `delete-${randomUUID()}`;
    const first = await context.newPage();
    await harness(first);
    await call(first, 'create', { name });
    await call(first, 'flush', { name });
    await call(first, 'open', { name });
    const edited = await call(first, 'invoke', {
      name, tool: 'edit',
      args: { operations: [...twoFileEdit, { op: 'remove', node: 'script/acts/act-i/scenes/i-2-the-cigarette-case-and-bunburying' }] },
    });
    expect(edited.error).toBeUndefined();
    await first.close({ runBeforeUnload: false });

    const second = await context.newPage();
    await harness(second);
    const before = await stored(second, name);
    const raw = (await call(second, 'inspect', { name, paths: [deleted] }))[deleted];
    const deletedFile = raw === null ? 'absent' : typeof raw !== 'string' ? `listed, but readFile returned ${String(raw)}`
      : raw === original ? 'intact' : `damaged (${raw.length} of ${original.length} characters)`;
    let after: unknown;
    try {
      await call(second, 'open', { name });
      after = await stored(second, name);
    } catch (error) {
      after = `could not open: ${(error as Error).message}`;
    }
    console.log(`delete ${attempt}: stored ${JSON.stringify(before)}, I.2 text ${deletedFile}; after reopening ${JSON.stringify(after)}`);
    await second.close();
    expect([{ journal: false, title: 'old', text: 'old' }, { journal: false, title: 'new', text: 'new' }]).toContainEqual(after);
    expect(deletedFile === 'intact' || (deletedFile === 'absent' && (after as Json).title === 'new'), deletedFile).toBe(true);
  }
});
