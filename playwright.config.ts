import { defineConfig } from '@playwright/test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const runDir = process.env.MORGAN_E2E_DIR || mkdtempSync(join(tmpdir(), 'morgan-e2e-'))
process.env.MORGAN_E2E_DIR = runDir
const port = process.env.MORGAN_E2E_PORT || '14321'

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `node tools/browser/start.mjs --fixture empty`,
    url: `http://127.0.0.1:${port}`,
    timeout: 180_000,
    reuseExistingServer: false,
    env: { MORGAN_DATA_DIR: join(runDir, 'data'), MORGAN_TELEMETRY_DIR: join(runDir, 'telemetry'), MORGAN_VITE_PORT: port, MORGAN_AGENT_PROVIDER: 'fake' },
  },
})
