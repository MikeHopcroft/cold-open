import { defineConfig, devices } from '@playwright/test';

const port = 5181;

export default defineConfig({
  testDir: '.',
  reporter: 'list',
  workers: 1, // The tests share one pretend database.
  use: { baseURL: `http://127.0.0.1:${port}`, viewport: { width: 1280, height: 800 } },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium', viewport: { width: 1280, height: 800 } } }],
  webServer: {
    command: 'node page/start.ts', cwd: '..', env: { PORT: String(port), FOUNDRY_ENDPOINT: '' },
    url: `http://127.0.0.1:${port}`, reuseExistingServer: false, gracefulShutdown: { signal: 'SIGTERM', timeout: 5000 },
  },
});
