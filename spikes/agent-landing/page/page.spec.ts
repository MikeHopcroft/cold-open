import { expect, test } from '@playwright/test';
import type { Browser, Locator, Page } from '@playwright/test';

/** Stage 5, as far as a test can judge it: two authors, and the scripted agent. */

let drafts = 0;
const problems: string[] = [];

async function authors(browser: Browser, scene: RegExp = /^I\.2/): Promise<[Page, Page]> {
  const draft = `page-${process.pid}-${++drafts}`;
  const pages: Page[] = [];
  for (const name of ['Ana', 'Ben']) {
    const page = await (await browser.newContext()).newPage();
    page.on('pageerror', (error) => problems.push(`${name}: ${error.message}`));
    page.on('console', (message) => { if (message.type() === 'error') problems.push(`${name}: ${message.text()}`); });
    if (!pages.length) await page.request.post('/draft', { data: JSON.stringify({ name: draft }) });
    await page.goto(`/?name=${name}&draft=${draft}`);
    await page.getByRole('button', { name: scene }).click();
    await expect(text(page)).toBeVisible();
    pages.push(page);
  }
  return pages as [Page, Page];
}

const text = (page: Page) => page.getByLabel('Scene text');
const title = (page: Page) => page.getByLabel('Scene title');
const saved = (page: Page) => page.waitForFunction(() => window.client.saved);
const pace = (page: Page, milliseconds: number) => page.request.post('/pace', { data: JSON.stringify({ milliseconds }) });
const run = (page: Page, request: string) => page.getByRole('article', { name: request }).first();
const button = (within: Locator, name: string) => within.getByRole('button', { name, exact: true });
async function ask(page: Page, request: string): Promise<Locator> {
  await page.getByLabel('Ask the agent').fill(request);
  await page.keyboard.press('Enter');
  return run(page, request);
}
/** Everything in the scene, including what has not been drawn. */
const whole = (page: Page) => page.evaluate(() => {
  const { client } = window;
  const open = (client.provider.awareness!.getLocalState() as { scene: string }).scene;
  const find = (value: unknown): string | undefined => {
    if (value === null || typeof value !== 'object') return undefined;
    if ((value as { $id?: string }).$id === open) return (value as { text: { $text: string } }).text.$text;
    return Object.values(value).map(find).find(Boolean);
  };
  return client.document.getText(find(client.tree)).toString();
});

/** Watches where some words are on every frame, to catch even a short jump. */
async function watch(page: Page, words: string): Promise<() => Promise<number>> {
  await page.evaluate((wanted) => {
    const find = () => [...document.querySelectorAll('.scene-text .cm-line')].find((line) => line.textContent!.includes(wanted));
    const start = find()!.getBoundingClientRect().top;
    const watching = { worst: 0, stop: false };
    Object.assign(window, { watching });
    const look = () => {
      const line = find();
      watching.worst = Math.max(watching.worst, line ? Math.abs(line.getBoundingClientRect().top - start) : 999);
      if (!watching.stop) requestAnimationFrame(look);
    };
    look();
  }, words);
  return () => page.evaluate(() => {
    const { watching } = window as unknown as { watching: { worst: number; stop: boolean } };
    watching.stop = true;
    return watching.worst;
  });
}

test.beforeEach(async ({ page }) => { problems.length = 0; await pace(page, 150); });
test.afterEach(() => { expect(problems).toEqual([]); });

test('everyone sees what the agent is doing, what it did, and that it was undone', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  await pace(ana, 700);
  const mine = await ask(ana, 'rename Bunbury to Bosworth');
  await expect(run(ben, 'rename Bunbury to Bosworth').getByRole('status')).toContainText(/Starting|Searching|Editing/);
  await expect(mine).toContainText(/Changed \d+ things/, { timeout: 15_000 });
  await expect(title(ben)).toHaveText('I.2 - The Cigarette Case and Bosworthing');
  await expect(ben.locator('.outline')).toContainText('I.9 - Packing for Bosworth');
  await expect(run(ben, 'rename Bunbury to Bosworth')).toContainText('Done.');

  await button(mine, 'View').click();
  await expect(mine.locator('.change').first()).toContainText('Bosworth');
  await mine.getByRole('button', { name: 'I.9 - Packing for Bosworth', exact: true }).first().click();
  await expect(title(ana)).toHaveText('I.9 - Packing for Bosworth');

  // Anyone can undo it, and anyone can bring it back.
  await button(run(ben, 'rename Bunbury to Bosworth'), 'Undo').click();
  await expect(mine).toContainText('Undone.');
  await expect(title(ana)).toHaveText('I.9 - Packing for Bunbury');
  await button(mine, 'Redo').click();
  await expect(title(ben)).toHaveText('I.2 - The Cigarette Case and Bosworthing');
});

test('it is clear which agent this is, and who asked it', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  await expect(ana.getByLabel('Agent', { exact: true })).toContainText('This is a small script, not a model.');
  await ask(ana, 'change the title of I.8 to Star Wars');
  await expect(run(ben, 'change the title of I.8 to Star Wars')).toContainText('Ana asked the scripted agent:');
  await expect(run(ben, 'change the title of I.8 to Star Wars')).toContainText('I am only a script.');
});

test('someone who joins later sees earlier runs', async ({ browser }) => {
  const [ana] = await authors(browser);
  await expect(await ask(ana, 'rename Bunbury to Bosworth')).toContainText('Changed');
  await ana.reload();
  await expect(run(ana, 'rename Bunbury to Bosworth')).toContainText('Changed');
});

for (const writing of [false, true]) {
  test(`work that lands and is undone all around you does not move what you are ${writing ? 'writing' : 'reading'}`, async ({ browser }) => {
    const [ana, ben] = await authors(browser);
    const scroller = ben.locator('.scene-text .cm-scroller');
    await text(ben).click();
    await scroller.evaluate((element) => { element.scrollTop = 2600; });
    await ben.waitForTimeout(300);
    const words = await ben.evaluate(() => {
      const { top, height } = document.querySelector('.scene-text .cm-scroller')!.getBoundingClientRect();
      return [...document.querySelectorAll('.scene-text .cm-line')].find((line) => line.getBoundingClientRect().top > top + height / 3
        && line.textContent!.length > 45 && !/[[\]]/.test(line.textContent!))!.textContent!;
    });
    if (writing) {
      await text(ben).locator('.cm-line', { hasText: words }).click();
      await ben.keyboard.press('End');
      await ben.keyboard.type(' HERE');
      await saved(ben);
    } else {
      await ana.getByLabel('Ask the agent').click();
      await ben.evaluate(() => (document.activeElement as HTMLElement).blur());
    }
    const stop = await watch(ben, words);
    const before = await whole(ben);
    // Removes about 28 directions, above, in, and below what Ben can see.
    const work = await ask(ana, 'cut the stage directions');
    await expect(work).toContainText('Changed', { timeout: 15_000 });
    await ben.waitForTimeout(400);
    expect(await whole(ben)).not.toContain('[Sitting down on the sofa.]');
    if (writing) await ben.keyboard.type(' AND STILL HERE');
    await saved(ben);
    await button(work, 'Undo').click();
    await expect(work).toContainText('Undone.');
    await ben.waitForTimeout(400);
    expect(await whole(ben)).toContain('[Sitting down on the sofa.]');
    expect(await stop(), 'pixels moved, at worst').toBeLessThan(2);
    if (!writing) return expect(await whole(ben)).toBe(before);
    await ben.keyboard.type('!');
    await saved(ben);
    expect(await whole(ben)).toBe(before.replace(' HERE', ' HERE AND STILL HERE!'));
  });
}

test('what you type while the agent works and lands is all there', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  await pace(ana, 400);
  await text(ben).click();
  await ben.keyboard.press('ControlOrMeta+Home');
  const work = await ask(ana, 'cut the stage directions');
  const sentence = 'It was raining, and nobody in the room would say so. ';
  const typing = ben.keyboard.type(sentence.repeat(3), { delay: 25 });
  await expect(work).toContainText('Changed', { timeout: 20_000 });
  await typing;
  await saved(ben);
  expect(await whole(ben)).toContain(sentence.repeat(3));
  expect(await whole(ben)).not.toContain('[Sitting down on the sofa.]');
});

test('the agent also fixes what you write while it works', async ({ browser }) => {
  const [ana, ben] = await authors(browser, /^I\.1 /);
  await pace(ana, 600);
  const work = await ask(ana, 'rename Bunbury to Bosworth');
  await text(ben).click();
  await ben.keyboard.press('ControlOrMeta+Home');
  await ben.keyboard.type('Bunbury waits outside. ');
  await expect(work.getByRole('status')).toContainText('Checking', { timeout: 15_000 });
  await expect(work).toContainText('written while I worked', { timeout: 15_000 });
  expect(await whole(ben)).toMatch(/^Bosworth waits outside\. /);
});

test('Stop ends it, and nothing changes', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  await pace(ana, 1000);
  const before = await whole(ana);
  const work = await ask(ana, 'cut the stage directions');
  await expect(work.getByRole('status')).toContainText('Reading', { timeout: 10_000 });
  await button(run(ben, 'cut the stage directions'), 'Stop').click();
  await expect(work).toContainText('Stopped. Nothing was changed.');
  await ana.waitForTimeout(2500);
  expect(await whole(ana)).toBe(before);
  await expect(work).not.toContainText('Changed');
});

test('undo keeps the words that you changed, and lets you choose the original', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  const work = await ask(ana, 'rename Bunbury to Bosworth');
  await expect(work).toContainText('Changed', { timeout: 15_000 });
  await title(ben).click();
  await ben.keyboard.press('End');
  await ben.keyboard.type('s, Again');
  await ben.keyboard.press('Enter');
  await saved(ben);
  await button(work, 'Undo').click();
  await expect(work).toContainText('1 thing needs a look');
  await expect(title(ana)).toHaveText('I.2 - The Cigarette Case and Bosworthings, Again');
  await expect(ana.locator('.outline')).toContainText('I.9 - Packing for Bunbury');
  await button(work, 'Use the other version').click();
  await expect(title(ben)).toHaveText(/^I\.2 - The Cigarette Case and Bunburying/);
  await expect(work).not.toContainText('needs a look');
});

test('one change can be undone by itself', async ({ browser }) => {
  const [ana] = await authors(browser);
  const work = await ask(ana, 'rename Bunbury to Bosworth');
  await expect(work).toContainText('Changed', { timeout: 15_000 });
  await button(work, 'View').click();
  await button(work.locator('.change', { hasText: 'I.2 - The Cigarette Case and Bosworthing, title' }), 'Undo this').click();
  await expect(title(ana)).toHaveText('I.2 - The Cigarette Case and Bunburying');
  await expect(ana.locator('.outline')).toContainText('I.9 - Packing for Bosworth');
  await expect(work).toContainText('Changed');
});

test('Ctrl+Z undoes your own typing, never the agent\'s work', async ({ browser }) => {
  const [ana] = await authors(browser);
  await text(ana).click();
  await ana.keyboard.press('ControlOrMeta+Home');
  await ana.keyboard.type('MINE ');
  await saved(ana);
  await expect(await ask(ana, 'cut the stage directions')).toContainText('Changed', { timeout: 15_000 });
  await text(ana).click();
  for (let press = 0; press < 5; press++) await ana.keyboard.press('ControlOrMeta+z');
  await saved(ana);
  expect(await whole(ana)).not.toMatch(/MINE|Sitting down on the sofa/);
});

test('a beat added to a short scene does not move the text below', async ({ browser }) => {
  const [ana, ben] = await authors(browser, /^I\.9/);
  await text(ben).locator('.cm-line', { hasText: 'A glass of sherry, Lane.' }).click();
  const stop = await watch(ben, 'A glass of sherry, Lane.');
  for (let beat = 0; beat < 3; beat++) {
    await ana.getByRole('button', { name: 'Add beat' }).click();
    await ana.keyboard.type('Lane pours.');
    await ana.keyboard.press('Enter');
  }
  await saved(ana);
  await ben.waitForTimeout(400);
  expect(await stop(), 'pixels moved, at worst').toBeLessThan(2);
});

test('an emoji that the browser swaps for a similar one arrives whole', async ({ browser }) => {
  const [ana, ben] = await authors(browser);
  await text(ana).click();
  await ana.keyboard.press('ControlOrMeta+Home');
  await ana.keyboard.insertText('🎭 tea 👩🏽 x');
  // As autocorrect or an emoji keyboard does: it changes the page, and the editor works out what happened.
  const swap = (from: string, to: string) => text(ana).evaluate((editor, [from, to]) => {
    const nodes = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
    while (nodes.nextNode()) {
      const { currentNode: node } = nodes;
      if (node.nodeValue!.includes(from!)) node.nodeValue = node.nodeValue!.replace(from!, to!);
    }
  }, [from, to]);
  for (const [from, to, result] of [['🎭', '🎪', '🎪 tea 👩🏽 x'], ['👩🏽', '👩🏿', '🎪 tea 👩🏿 x'], ['🎪', 'a', 'a tea 👩🏿 x']] as const) {
    await swap(from, to);
    for (const page of [ana, ben]) await expect.poll(async () => (await whole(page)).slice(0, result.length)).toBe(result);
  }
});
