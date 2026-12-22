import { defineConfig, devices } from '@playwright/test';

const API_PORT = 4100;
const WEB_PORT = 5174; // not 5173, so it never collides with a developer's own `npm run dev`
const WEB = `http://localhost:${WEB_PORT}`;
const CI = !!process.env.CI;

export default defineConfig({
  testDir: './tests',
  // Each test signs up its own users, so tests don't share state and can run in parallel against one server.
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 2 : 0,
  workers: CI ? 2 : undefined,
  timeout: 45_000,
  expect: { timeout: 8_000 },
  reporter: CI ? [['github'], ['html', { open: 'never' }], ['list']] : [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: WEB,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    // The app keeps long-lived SSE connections open, so "network idle" never happens; tests wait on UI instead.
  },
  projects: [
    { name: 'desktop-chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: /mobile\.spec\.ts/ },
    // A phone-sized, touch-enabled Chromium (the same engine the Android WebView uses).
    { name: 'mobile-chromium', use: { ...devices['Pixel 7'] }, testMatch: /(mobile|auth|trips|saved)\.spec\.ts/ },
  ],
  webServer: [
    {
      command: 'npm run e2e:server',
      cwd: '../backend',
      url: `http://127.0.0.1:${API_PORT}/__e2e/health`,
      reuseExistingServer: !CI,
      timeout: 120_000,
      stdout: 'pipe',
      env: { E2E_API_PORT: String(API_PORT), E2E_WEB_ORIGIN: WEB },
    },
    {
      command: `npm run dev -- --port ${WEB_PORT} --strictPort`,
      cwd: '../frontend',
      url: WEB,
      reuseExistingServer: !CI,
      timeout: 120_000,
      env: {
        // Pinned (even to empty) so a developer's frontend/.env can't leak real keys into the tests.
        VITE_API_URL: `http://localhost:${API_PORT}`,
        VITE_GOOGLE_CLIENT_ID: 'e2e-google-client',
        VITE_GOOGLE_MAPS_API_KEY: '',
        VITE_SENTRY_DSN: '',
        VITE_PLAUSIBLE_DOMAIN: '',
      },
    },
  ],
});
