import { expect, test } from '@playwright/test';

test('introduces cold-open and clearly states the current scope', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('cold-open — Experimental prototype');
  await expect(page.getByRole('heading', {
    name: 'cold-open',
    level: 1,
  })).toBeVisible();
  const main = page.getByRole('main');
  await expect(main.getByText('Experimental — not ready for writing projects.', { exact: true }))
    .toBeVisible();
  await expect(main).toContainText('This version only serves this page.');
  await expect(main).toContainText('There is no editor, project storage, or AI integration.');
  await expect(main).toContainText('It does not create or save documents.');
  await expect(page.getByRole('link', { name: 'GitHub repository' }))
    .toHaveAttribute('href', 'https://github.com/MikeHopcroft/cold-open');
});
