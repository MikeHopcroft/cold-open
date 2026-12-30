import { expect, test } from '@playwright/test';
import type { Browser, Locator, Page } from '@playwright/test';

/** Stage 5, as far as a test can judge it: two authors in two browsers. */

let drafts = 0;
const problems: string[] = [];

async function authors(browser: Browser, scene: RegExp = /^I\.2/): Promise<[Page, Page]> {
  const draft = `page-${process.pid}-${++drafts}`;
  const pages: Page[] = [];
  for (const name of ['Ana', 'Ben']) {
    const page = await (await browser.newContext()).newPage();
    page.on('pageerror', (error) => problems.push(`${name}: ${error.message}`));
    page.on('console', (message) => { if (message.type() === 'error') problems.push(`${name}: ${message.text()}`); });
    if (!pages.length) await page.request.post(`/draft?name=${draft}`);
    await page.goto(`/?name=${name}&draft=${draft}`);
    await page.getByRole('button', { name: scene }).click();
    await expect(text(page)).toBeVisible();
    pages.push(page);
  }
  return pages as [Page, Page];
}

const text = (page: Page) => page.getByLabel('Scene text');
const outline = (page: Page) => page.locator('.outline');
const status = (page: Page) => page.getByRole('status');
const pretend = (page: Page, mode: string) => page.getByLabel('Database').selectOption(mode);
const box = async (locator: Locator) => (await locator.boundingBox())!;
const saved = (page: Page) => page.waitForFunction(() => window.client.saved);
/** Where the cursor is on the screen, and the words around it. */
const cursor = (page: Page) => page.evaluate(() => {
  const selection = getSelection()!;
  const range = selection.getRangeAt(0);
  const { top, left } = range.getBoundingClientRect();
  // The editor puts invisible characters around other people's cursors.
  return { top, left, selected: selection.toString().replaceAll('\u2060', ''), before: range.startContainer.textContent!.slice(0, range.startOffset) };
});
/** Selects words in the scene by double-clicking the first and shift-clicking after the last. */
async function select(page: Page, words: string) {
  const line = text(page).locator('.cm-line', { hasText: words }).first();
  await line.evaluate((element, wanted) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = node.textContent!.indexOf(wanted);
      if (at >= 0) getSelection()!.setBaseAndExtent(node, at, node, at + wanted.length);
    }
  }, words);
  await page.waitForTimeout(50);
}

test.beforeEach(() => { problems.length = 0; });
test.afterEach(async ({ request }) => {
  await request.post('/pretend?mode=fine');
  expect(problems).toEqual([]);
});

test('moving, renaming, and editing around someone leaves their cursor and scroll position alone', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  await text(ben).click();
  // Far enough down that the start of the scene is out of sight.
  await ben.locator('.scene-text .cm-scroller').evaluate((element) => { element.scrollTop = 900; });
  await ben.waitForTimeout(200);
  const line = ben.locator('.scene-text .cm-line').filter({ hasText: /\w{4}/ }).nth(12);
  await line.click();
  await ben.keyboard.type('HERE');
  await saved(ben);
  const start = await cursor(ben);
  expect(start.before).toContain('HERE');
  expect(await ben.locator('.scene-text .cm-scroller').evaluate((element) => element.scrollTop)).toBeGreaterThan(500);
  expect(await ben.evaluate(() => document.scrollingElement!.scrollHeight - innerHeight)).toBe(0);

  const steps: [string, () => Promise<unknown>][] = [
    ['move down', () => ana.getByRole('button', { name: 'Move down' }).click()],
    ['move to another act', () => ana.getByLabel('Act').selectOption({ label: 'Act III' })],
    ['rename', async () => { await ana.getByLabel('Scene title').click(); await ana.keyboard.type('NEW '); await ana.keyboard.press('Enter'); }],
    ['type a new first line', async () => { await text(ana).click(); await ana.keyboard.press('ControlOrMeta+Home'); await ana.keyboard.type('One\nTwo\nThree\n'); }],
    ['edit a beat', async () => { await ana.getByLabel('Beat', { exact: true }).first().click(); await ana.keyboard.type('Now '); await ana.keyboard.press('Enter'); }],
  ];
  for (const [name, step] of steps) {
    await step();
    await saved(ana);
    await ben.waitForTimeout(400);
    const now = await cursor(ben);
    expect(now.before, name).toBe(start.before);
    expect(Math.abs(now.top - start.top), `${name}: moved on screen`).toBeLessThan(2);
    expect(Math.abs(now.left - start.left), `${name}: moved on screen`).toBeLessThan(2);
  }
  await expect(ben.getByLabel('Act')).toHaveValue(await ana.getByLabel('Act').inputValue());
  // Ben can go straight on typing.
  await ben.keyboard.type('!');
  expect((await cursor(ben)).before).toBe(`${start.before}!`);
});

test('lines added above what someone is reading or writing do not move it, however often', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  const scroller = ben.locator('.scene-text .cm-scroller');
  for (const writing of [false, true]) {
    if (writing) await text(ben).locator('.cm-line').filter({ hasText: /\w{4}/ }).nth(12).click();
    await scroller.evaluate((element) => { element.scrollTop = 1200; });
    await ben.waitForTimeout(300);
    // Watches the first line in view on every frame, to catch even a short jump.
    await ben.evaluate(() => {
      const top = document.querySelector('.scene-text .cm-scroller')!.getBoundingClientRect().top;
      const line = [...document.querySelectorAll('.scene-text .cm-line')].find((element) => element.getBoundingClientRect().top >= top && element.textContent!.trim())!;
      const start = line.getBoundingClientRect().top;
      const watch = { worst: 0, stop: false };
      Object.assign(window, { watch });
      const look = () => {
        watch.worst = Math.max(watch.worst, line.isConnected ? Math.abs(line.getBoundingClientRect().top - start) : 999);
        if (!watch.stop) requestAnimationFrame(look);
      };
      look();
    });
    await text(ana).click();
    await ana.keyboard.press('ControlOrMeta+Home');
    for (let line = 0; line < 12; line++) await ana.keyboard.type(`Line ${line}\n`, { delay: 15 });
    await ana.keyboard.press('ControlOrMeta+z');
    await saved(ana);
    await ben.waitForTimeout(500);
    const worst = await ben.evaluate(() => {
      const { watch } = window as unknown as { watch: { worst: number; stop: boolean } };
      watch.stop = true;
      return watch.worst;
    });
    expect(worst, writing ? 'while writing' : 'while reading').toBeLessThan(2);
  }
});

test("a selection survives someone else's typing before and inside it", async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  await select(ben, 'What brings you');
  await text(ana).click();
  await ana.keyboard.press('ControlOrMeta+Home');
  await ana.keyboard.type('Before. ');
  await select(ana, 'brings');
  await ana.keyboard.type('takes');
  await saved(ana);
  await expect.poll(async () => (await cursor(ben)).selected).toBe('What takes you');
});

test('clicking into a title or beat moves nothing, and puts the cursor where you clicked', async ({ browser }) => {
  const [ana] = await authors(browser);
  for (const item of [ana.getByLabel('Scene title'), ana.getByLabel('Beat', { exact: true }).nth(1)]) {
    const rects = () => item.evaluate((element) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const lines = new Set<string>();
      while (walker.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(walker.currentNode);
        for (const { left, top, width } of range.getClientRects()) if (width > 1) lines.add(`${Math.round(left)},${Math.round(top)}`);
      }
      return [...lines];
    });
    const [before, below] = [await rects(), await box(text(ana))];
    const { x, y } = await box(item);
    await ana.mouse.click(x + 180, y + 10);
    await expect(item).toBeFocused();
    expect(await rects()).toEqual(before);
    expect(await box(text(ana))).toEqual(below);
    const { left } = await cursor(ana);
    expect(Math.abs(left - (x + 180))).toBeLessThan(10);
    await ana.keyboard.press('Enter');
    await expect(item).not.toBeFocused();
    // The editor is replaced a moment after it loses the focus.
    await expect.poll(rects).toEqual(before);
  }
});

test('titles stay on one line, whether typed or pasted', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  await ana.getByLabel('Scene title').click();
  await ana.keyboard.press('ControlOrMeta+a');
  await ana.getByLabel('Scene title').evaluate((element) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'The\nCigarette\n\nCase');
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await ana.keyboard.type('!');
  await ana.keyboard.press('Enter');
  await expect(ana.getByLabel('Scene title')).toHaveText('The Cigarette Case!');
  await expect(outline(ben)).toContainText('The Cigarette Case!');
});

test('the saved indicator stays quiet while saving works, and is right when it does not', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  await text(ana).click();
  const seen = new Set<string>();
  for (let step = 0; step < 25; step++) {
    await ana.keyboard.type('x');
    seen.add(await status(ana).innerText());
    await ana.waitForTimeout(80);
  }
  expect([...seen]).toEqual(['Saved']);
  await pretend(ana, 'slow');
  await text(ana).click();
  await ana.keyboard.type('slow ');
  await ana.waitForTimeout(1000);
  await expect(status(ana)).toHaveText('Saved');

  await pretend(ana, 'down');
  await text(ana).click();
  await ana.keyboard.type('while it is down');
  await expect(status(ana)).toHaveText(/Not saved for|Not connected.*only on this computer/, { timeout: 8000 });
  await expect(text(ben)).not.toContainText('while it is down');
  await pretend(ana, 'fine');
  await expect(status(ana)).toHaveText('Saved', { timeout: 15_000 });
  await saved(ana);
  await expect(text(ben)).toContainText('while it is down');
});

test('closing a tab warns only if something is not saved', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  await text(ana).click();
  await ana.keyboard.type('saved');
  await saved(ana);
  let asked = 0;
  ana.on('dialog', (dialog) => { asked++; void dialog.accept(); });
  ben.on('dialog', (dialog) => { asked++; void dialog.accept(); });
  await ana.close({ runBeforeUnload: true });
  await ana.waitForEvent('close');
  expect(asked).toBe(0);
  await pretend(ben, 'down');
  await text(ben).click();
  await ben.keyboard.type('not saved');
  await ben.close({ runBeforeUnload: true });
  await expect.poll(() => asked).toBe(1);
});

test('deleting a scene someone is typing in asks, tells them, and can be undone by them', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  await text(ben).click();
  await ben.keyboard.type('Ben was here. ');
  await saved(ben);
  await ana.getByRole('button', { name: 'Delete scene' }).click();
  const question = ana.getByRole('alertdialog');
  await expect(question).toContainText('Ben is typing here. Delete it anyway?');
  await question.getByRole('button', { name: 'Cancel' }).click();
  await expect(outline(ana).getByRole('button', { name: /^I\.2/ })).toBeVisible();
  await ana.getByRole('button', { name: 'Delete scene' }).click();
  await question.getByRole('button', { name: 'Delete' }).click();

  await expect(ben.getByRole('alert')).toContainText('Ana deleted this scene. Your writing is still being saved');
  await ben.keyboard.type('And still is. ');
  expect((await cursor(ben)).before).toContain('Ben was here. And still is. ');
  await saved(ben);
  await ben.getByRole('alert').getByRole('button', { name: 'Restore' }).click();
  await expect(ben.getByRole('alert')).toHaveCount(0);
  await outline(ana).getByRole('button', { name: /^I\.2/ }).click();
  await expect(text(ana)).toContainText('Ben was here. And still is. ');
});

test('a beat deleted while someone edits it stays until they leave, and can be restored', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  const beats = ben.getByLabel('Beat', { exact: true });
  const count = await beats.count();
  await beats.nth(1).click();
  await ben.waitForTimeout(100);
  await ana.locator('.beat').nth(1).hover();
  await ana.locator('.beat').nth(1).getByRole('button', { name: 'Delete beat' }).click();
  await expect(ana.getByLabel('Beat', { exact: true })).toHaveCount(count - 1);
  const restore = ben.getByRole('button', { name: 'Deleted. Restore' });
  await expect(restore).toBeVisible();
  await expect(beats).toHaveCount(count);
  await ben.keyboard.type('KEPT');
  await restore.click();
  await expect(restore).toHaveCount(0);
  await expect(ana.getByLabel('Beat', { exact: true })).toHaveCount(count);
  await expect(ana.getByLabel('Beat', { exact: true }).nth(1)).toContainText('KEPT');
  // And if they leave it instead, it goes.
  await beats.nth(1).click();
  await ben.keyboard.press('Enter');
  await ana.waitForTimeout(100);
  await ana.locator('.beat').nth(1).hover();
  await ana.locator('.beat').nth(1).getByRole('button', { name: 'Delete beat' }).click();
  const question = ana.getByRole('alertdialog');
  await question.getByRole('button', { name: 'Delete' }).click();
  await expect(beats).toHaveCount(count - 1);
});

test("each sees the other's cursor soon after a click, in a beat or a scene, and it stays when they switch windows", async ({ browser, headless }) => {
  const [ana, ben] = await authors(browser);
  // Playwright normally makes every page believe that it has the focus. Run with --headed to use real windows.
  for (const page of [ana, ben]) {
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setFocusEmulationEnabled', { enabled: false });
  }
  const others = (page: Page) => page.locator('main :is(.cursor, .cm-ySelectionCaret)');
  const beat = (page: Page) => page.getByLabel('Beat', { exact: true }).nth(1);
  for (const place of [beat, (page: Page) => text(page).locator('.cm-line').first()]) {
    await ana.bringToFront();
    const before = await box(beat(ben));
    await place(ana).click();
    // The second time, this closes the beat, because she goes elsewhere on the page.
    await expect(ana.locator('.beat .cm-editor')).toHaveCount(place === beat ? 1 : 0);
    await expect(others(ben)).toHaveCount(1, { timeout: 1500 });
    expect(await box(beat(ben)), 'A cursor moves nothing.').toEqual(before);
    await ben.bringToFront();
    if (headless) {
      // The page keeps its active element, as it does when another window takes the focus.
      await ana.evaluate(() => {
        document.hasFocus = () => false;
        document.activeElement!.dispatchEvent(new FocusEvent('blur'));
        dispatchEvent(new FocusEvent('blur'));
      });
    }
    await expect.poll(() => ana.evaluate(() => document.hasFocus())).toBe(false);
    await place(ben).click();
    await ben.keyboard.type('Ben ');
    await expect(others(ana)).toHaveCount(1, { timeout: 1500 });
    // Ana's beat stays open while she is away.
    await expect(ana.locator('.beat .cm-editor')).toHaveCount(place === beat ? 1 : 0);
    await ben.waitForTimeout(700);
    await expect(others(ben)).toHaveCount(1);
    await expect(others(ana)).toHaveCount(1);
    if (headless) await ana.evaluate(() => { document.hasFocus = () => true; });
  }
});

test('two people can type in the same line, and undo only their own words', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  const line = async (page: Page) => (await text(page).locator('.cm-line').first().innerText()).replace(/[\u2060\n]/g, '').replace(/(Ana|Ben)$/, '');
  await text(ana).click();
  await ana.keyboard.press('ControlOrMeta+Home');
  await text(ben).click();
  await ben.keyboard.press('ControlOrMeta+Home');
  await ben.keyboard.press('End');
  await Promise.all([ana.keyboard.type('Ana types. ', { delay: 40 }), ben.keyboard.type(' Ben types.', { delay: 40 })]);
  for (const page of [ana, ben]) await expect.poll(() => line(page)).toMatch(/^(Ben)?Ana types\. (Ana)?\[Enter Lane\.\] Ben types\.$/);
  await expect(ana.locator('.cm-ySelectionInfo')).toHaveText('Ben');
  await ana.keyboard.press('ControlOrMeta+z');
  for (const page of [ana, ben]) await expect.poll(() => line(page)).toMatch(/^(Ana)?\[Enter Lane\.\] Ben types\.$/);
});

test('notes are highlighted for everyone, and come back after an undo', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  ana.on('dialog', (dialog) => void dialog.accept('Too polite?'));
  await select(ana, 'my dear Ernest');
  await ana.getByRole('button', { name: 'Add note' }).click();
  for (const page of [ana, ben]) {
    await expect(page.locator('.note')).toContainText('Too polite?');
    await expect(page.locator('.note-mark')).toHaveText('my dear Ernest');
  }
  await text(ana).focus();
  await select(ana, 'my dear Ernest');
  await ana.keyboard.press('Delete');
  await expect(ben.locator('.note')).toContainText('These words are gone.');
  await ana.keyboard.press('ControlOrMeta+z');
  for (const page of [ana, ben]) await expect(page.locator('.note-mark')).toHaveText('my dear Ernest');
});

test('notes work on beats too, and stay highlighted when nobody is editing the beat', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  ana.on('dialog', (dialog) => void dialog.accept('Which case?'));
  const beat = (page: Page) => page.getByLabel('Beat', { exact: true }).nth(1);
  await beat(ana).click();
  await expect(beat(ana)).toBeFocused();
  // Select with the mouse, as an author would.
  const { x, y } = await box(beat(ana));
  await ana.mouse.move(x + 1, y + 10);
  await ana.mouse.down();
  await ana.mouse.move(x + 150, y + 10, { steps: 5 });
  await ana.mouse.up();
  const { selected } = await cursor(ana);
  expect(selected.length).toBeGreaterThan(5);
  await ana.getByRole('button', { name: 'Add note' }).click();
  for (const page of [ana, ben]) {
    await expect(page.locator('.note')).toContainText('Which case?');
    await expect(beat(page).locator('.note-mark')).toHaveText(selected);
  }
  await ana.keyboard.press('Enter');
  await expect(beat(ana)).not.toBeFocused();
  await expect(beat(ana).locator('.note-mark')).toHaveText(selected);
  // Clicking after the highlight still puts the cursor where it was clicked.
  await ben.mouse.click(x + 300, y + 10);
  await expect(beat(ben)).toBeFocused();
  expect(Math.abs((await cursor(ben)).left - (x + 300))).toBeLessThan(10);
});

test('a new scene opens with its title ready to type', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  await outline(ana).getByRole('button', { name: 'Add scene' }).first().click();
  await expect(ana.getByLabel('Scene title')).toBeFocused();
  await ana.keyboard.type('The Garden');
  await ana.keyboard.press('Enter');
  await ana.getByRole('button', { name: 'Add beat' }).click();
  await expect(ana.getByLabel('Beat', { exact: true })).toBeFocused();
  await ana.keyboard.type('Fog.');
  await ana.keyboard.press('Enter');
  await outline(ben).getByRole('button', { name: 'The Garden' }).click();
  await expect(ben.getByLabel('Beat', { exact: true })).toHaveText('Fog.');
});
