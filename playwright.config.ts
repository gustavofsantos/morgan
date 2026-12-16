import { defineConfig, devices } from '@playwright/test'

// Browser checks for the web shell (`pnpm web`). Chromium comes from Playwright's own install
// (`pnpm exec playwright install chromium`), or from the browser the Claude container ships.
const PORT = 1420

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  reporter: [['list']],
  use: {
    baseURL: `http://localhost:${PORT}`,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: 'pnpm web',
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
})
