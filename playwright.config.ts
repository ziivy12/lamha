import { defineConfig, devices } from '@playwright/test';

// CHROME points at an installed browser when Playwright's own is not there.
const launchOptions = { executablePath: process.env.CHROME };

export default defineConfig({
  testDir: 'e2e',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  reporter: 'list',
  use: { screenshot: 'only-on-failure', baseURL: 'http://localhost:4188/', locale: 'en-GB', launchOptions },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], launchOptions } },
    { name: 'phone', testMatch: /views|camera/, use: { ...devices['Pixel 7'], launchOptions } },
    // Safari's engine has no fake camera and no PDF printer, so it runs the rest.
    ...(process.env.CI ? [{ name: 'safari', testMatch: /views|journey/, grepInvert: /to Excel|no connection/, use: { ...devices['iPhone 15'] } }] : []),
  ],
  webServer: { command: 'npx vite preview --port 4188 --strictPort', url: 'http://localhost:4188/', reuseExistingServer: false },
});
