import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const token = randomBytes(32).toString('hex')
const telemetryDir = process.env.MORGAN_TELEMETRY_DIR || mkdtempSync(join(tmpdir(), 'morgan-browser-telemetry-'))
const env = { ...process.env, MORGAN_BROWSER_TOKEN: token, MORGAN_TELEMETRY_DIR: telemetryDir }
const bridge = spawn('cargo', ['run', '-p', 'morgan', '--no-default-features', '--features', 'dev-browser', '--', 'dev-server', ...process.argv.slice(2).filter((arg, i) => !(i === 0 && arg === '--'))], { env, stdio: ['ignore', 'pipe', 'inherit'] })
let vite
let stopping = false
function stop(code = 0) {
  if (stopping) return
  stopping = true
  bridge.kill('SIGTERM')
  vite?.kill('SIGTERM')
  process.exitCode = code
}
process.on('SIGINT', () => stop())
process.on('SIGTERM', () => stop())
bridge.on('exit', (code) => { if (!stopping) stop(code || 1) })
bridge.on('error', (error) => { console.error(error); stop(1) })
createInterface({ input: bridge.stdout }).on('line', (line) => {
  if (!line.startsWith('MORGAN_BRIDGE_URL=')) { console.log(line); return }
  const bridgeUrl = line.slice('MORGAN_BRIDGE_URL='.length)
  vite = spawn('pnpm', ['--filter', 'morgan-ui', 'exec', 'vite', '--host', '127.0.0.1', '--port', process.env.MORGAN_VITE_PORT || '1420', '--strictPort'], {
    env: { ...env, MORGAN_BRIDGE_URL: bridgeUrl, VITE_MORGAN_BROWSER: '1' }, stdio: 'inherit',
  })
  vite.on('exit', (code) => { if (!stopping) stop(code || 1) })
  vite.on('error', (error) => { console.error(error); stop(1) })
  console.log(`Telemetry: ${telemetryDir}`)
})
