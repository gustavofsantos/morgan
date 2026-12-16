import { type ChildProcess, spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// The scenarios in features/ against the real Morgan app, through tauri-driver (WebDriver), on Linux
// (WebKitWebDriver) and Windows (msedgedriver). macOS has no WebDriver for WKWebView.
// `make app-test` builds the app and runs this; see README.md.

const root = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..')
const exe = process.platform === 'win32' ? '.exe' : ''
const app = process.env.MORGAN_APP ?? join(root, 'target/debug', `morgan-app${exe}`)

// One Morgan of its own for the run: the launcher makes the folder, the workers inherit it.
process.env.MORGAN_HOME = process.env.MORGAN_E2E_HOME ??= mkdtempSync(join(tmpdir(), 'morgan-e2e-'))
process.env.MORGAN_BIN ??= join(root, 'target/debug', `morgan${exe}`)

let driver: ChildProcess | undefined
let closing = false

function stopDriver() {
  closing = true
  driver?.kill()
}

export const config: WebdriverIO.Config = {
  runner: 'local',
  hostname: '127.0.0.1',
  port: 4444,
  specs: ['./features/**/*.feature'],
  maxInstances: 1,
  capabilities: [{ maxInstances: 1, 'tauri:options': { application: app } } as WebdriverIO.Capabilities],
  logLevel: 'warn',
  waitforTimeout: 10_000,
  connectionRetryTimeout: 60_000,
  framework: 'cucumber',
  reporters: ['spec'],
  cucumberOpts: {
    require: ['./steps/**/*.ts'],
    timeout: 60_000,
    failFast: false,
  },

  beforeSession() {
    const binary = process.env.TAURI_DRIVER ?? join(homedir(), '.cargo/bin', `tauri-driver${exe}`)
    driver = spawn(binary, [], { stdio: [null, process.stdout, process.stderr] })
    driver.on('error', (error) => {
      console.error('tauri-driver não abriu:', error.message)
      process.exit(1)
    })
    driver.on('exit', (code) => {
      if (!closing) {
        console.error('tauri-driver saiu com', code)
        process.exit(1)
      }
    })
  },

  afterSession: stopDriver,

  onComplete() {
    if (process.env.MORGAN_E2E_KEEP == null) rmSync(process.env.MORGAN_E2E_HOME ?? '', { recursive: true, force: true })
  },
}

process.on('exit', stopDriver)
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    stopDriver()
    process.exit(130)
  })
}
