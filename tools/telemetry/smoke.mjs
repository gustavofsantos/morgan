#!/usr/bin/env node
// CI smoke test. Runs headless `morgan mcp`, makes one tool call, then checks telemetry.
//   node tools/telemetry/smoke.mjs <morgan-binary> on    built with dev-telemetry: `pnpm telemetry summary` lists the tool span
//   node tools/telemetry/smoke.mjs <morgan-binary> off   release build: no telemetry files appear
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [binary, mode] = process.argv.slice(2)
if (!binary || !['on', 'off'].includes(mode)) {
  console.error('usage: node smoke.mjs <morgan-binary> on|off')
  process.exit(2)
}

const root = mkdtempSync(join(tmpdir(), 'morgan-smoke-'))
const env = { ...process.env, MORGAN_DATA_DIR: join(root, 'data'), MORGAN_TELEMETRY_DIR: join(root, 'telemetry'), MORGAN_LOG: 'debug' }
const frames = [
  { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo: { name: 'smoke', version: '1' }, capabilities: {} } },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
  { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'health', arguments: {} } },
]

const child = spawn(binary, ['mcp'], { env, stdio: ['pipe', 'pipe', 'inherit'] })
let stdout = ''
child.stdout.on('data', (chunk) => (stdout += chunk))
const answered = new Promise((resolve) => child.stdout.on('data', () => stdout.includes('"id":2') && resolve()))
const exited = new Promise((resolve) => child.on('exit', resolve))
for (const frame of frames) child.stdin.write(JSON.stringify(frame) + '\n')
await answered
child.stdin.end()
await exited

function fail(message) {
  console.error(`smoke (${mode}): ${message}`)
  process.exit(1)
}

for (const line of stdout.split('\n').filter(Boolean)) {
  try {
    if (JSON.parse(line).jsonrpc !== '2.0') throw new Error()
  } catch {
    fail(`stdout carried a non-protocol line: ${line}`)
  }
}

const telemetryDir = env.MORGAN_TELEMETRY_DIR
if (mode === 'off') {
  const files = existsSync(telemetryDir) ? readdirSync(telemetryDir) : []
  if (files.length > 0) fail(`release build wrote telemetry files: ${files.join(', ')}`)
  console.log('smoke (off): no telemetry files, as expected')
} else {
  const cli = join(dirname(fileURLToPath(import.meta.url)), 'cli.mjs')
  const result = spawnSync(process.execPath, [cli, 'summary', '--since', '10m'], { env, encoding: 'utf8' })
  if (result.status !== 0) fail(`summary failed: ${result.stderr}`)
  if (!/mcp\.tool_call health\s+1\b/.test(result.stdout)) fail(`summary does not list the health tool span:\n${result.stdout}`)
  console.log(result.stdout)
  console.log('smoke (on): summary lists the tool span')
}
