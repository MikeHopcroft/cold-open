import { expect, test } from '@playwright/test';

test('introduces cold-open and clearly states the current scope', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/cold-open/);
  await expect(page.getByRole('heading', {
    name: 'Every story starts with a possibility.',
    level: 1,
  })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Development status' }))
    .toContainText('Writing and AI collaboration features are not implemented yet.');
  await expect(page.getByRole('link', { name: 'Follow the project on GitHub' }))
    .toHaveAttribute('href', 'https://github.com/MikeHopcroft/cold-open');
});
