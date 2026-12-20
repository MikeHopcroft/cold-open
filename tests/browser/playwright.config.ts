import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

// Runs the core in Chromium (tests/browser/harness) against LightningFS.
// Separate from playwright.config.ts, whose tests drive the built app.
const repository = fileURLToPath(new URL('../../', import.meta.url));

export default defineConfig({
  testDir: '.',
  testMatch: 'core.spec.ts',
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  timeout: 60_000,
  use: {
    baseURL: 'http://127.0.0.1:4174',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium' } },
  ],
  webServer: {
    command: 'node node_modules/vite/bin/vite.js --config tests/browser/vite.config.ts --port 4174 --strictPort',
    cwd: repository,
    url: 'http://127.0.0.1:4174',
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
