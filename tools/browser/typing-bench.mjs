// Typing and viewport latency on the stress fixture against the production UI bundle (#86).
// Builds `ui/dist`, serves it with `vite preview` behind the loopback bridge, and shims the Tauri IPC so
// the production bundle (which has no dev bridge) reaches the real core. Headless Chromium only: it does
// not reproduce the native WebView's paint.
//
//   node tools/browser/typing-bench.mjs [--chars 200] [--skip-build] [--trace] [--css '<rule>'] [--agent]
//                                       [--executable <chromium>]
//
// --agent: an agent session writes to the same document while you type (#68). It is the fake model's
// `edit:` script, a real run whose `doc.patch` calls go through the tool registry and the store, so
// the editor receives them as it receives any agent's writes, about every 300 ms, into the block after
// the one being typed in.
// Typing: keydown → frame committed (rAF, then a MessageChannel task that runs after the frame), and
// Event Timing entries (input → next paint, rounded to 8 ms, reported from 16 ms).
// Viewport: rAF intervals while wheel-panning and ctrl-wheel zooming; an interval over 20 ms is a dropped frame.
// --trace prints main-thread time per trace event name, per keystroke. --css injects a style rule (to test a hypothesis).
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium, webkit } from '@playwright/test'

const arg = (name, fallback) => {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : fallback
}
const chars = Number(arg('--chars', '200'))
const port = process.env.MORGAN_VITE_PORT || '1430'

if (!process.argv.includes('--skip-build')) {
  const build = spawnSync('pnpm', ['--filter', 'morgan-ui', 'build'], { stdio: 'inherit' })
  if (build.status !== 0) process.exit(build.status ?? 1)
}

const token = randomBytes(32).toString('hex')
const dataDir = mkdtempSync(join(tmpdir(), 'morgan-bench-'))
const withAgent = process.argv.includes('--agent')
const env = { ...process.env, MORGAN_BROWSER_TOKEN: token, MORGAN_TELEMETRY_DIR: dataDir, ...(withAgent ? { MORGAN_AGENT_PROVIDER: 'fake' } : {}) }
const children = []
const stop = () => children.forEach((child) => child.kill('SIGTERM'))
process.on('exit', stop)

const bridge = spawn('cargo', ['run', '-q', '-p', 'morgan', '--no-default-features', '--features', 'dev-browser', '--', 'dev-server', '--fixture', 'stress', '--data-dir', dataDir], { env, stdio: ['ignore', 'pipe', 'inherit'] })
children.push(bridge)
const bridgeUrl = await new Promise((resolve, reject) => {
  bridge.on('exit', (code) => reject(new Error(`bridge exited ${code}`)))
  createInterface({ input: bridge.stdout }).on('line', (line) => {
    if (line.startsWith('MORGAN_BRIDGE_URL=')) resolve(line.slice('MORGAN_BRIDGE_URL='.length))
  })
})
const preview = spawn('pnpm', ['--filter', 'morgan-ui', 'exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', port, '--strictPort'], {
  env: { ...env, MORGAN_BRIDGE_URL: bridgeUrl }, stdio: ['ignore', 'pipe', 'inherit'],
})
children.push(preview)
await new Promise((resolve) => createInterface({ input: preview.stdout }).on('line', (line) => { if (line.includes(port)) resolve() }))

const engine = arg('--browser', 'chromium')
const browser = await (engine === 'webkit' ? webkit : chromium).launch({ executablePath: arg('--executable') })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
// Production builds talk to Tauri only; route its IPC to the bridge.
await page.addInitScript(() => {
  globalThis.isTauri = true
  window.__TAURI_INTERNALS__ = {
    invoke: async (command, args) => {
      const response = await fetch(`/__morgan_dev/commands/${command}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(args ?? {}) })
      const result = await response.json()
      if (!response.ok) throw new Error(JSON.stringify(result))
      return result
    },
    transformCallback: () => 0,
    unregisterCallback: () => undefined,
  }
})
await page.goto(`http://127.0.0.1:${port}/`)
const doc = page.getByRole('article', { name: /^Product page 1$/ }).first()
await doc.waitFor()
await doc.click({ button: 'right' })
await page.getByRole('menuitem', { name: /^Expand/ }).click()
const editor = doc.getByRole('textbox', { name: 'Document body' })
const css = arg('--css')
if (css) await page.addStyleTag({ content: css })
await editor.click()
await page.waitForTimeout(1000)
const core = (command, args) => page.evaluate(([command, args]) => window.__TAURI_INTERNALS__.invoke(command, args), [command, args])
let agentBlock = null
if (withAgent) {
  // The block after the caret's is the agent's; the run lasts longer than the typing below.
  const blockId = await page.evaluate(() => {
    const block = window.getSelection()?.anchorNode?.parentElement?.closest('[data-block-id]')
    return block?.nextElementSibling?.getAttribute('data-block-id') ?? null
  })
  const content = (await core('knowledge', { query: { text: 'Product page 1', kind: 'doc' } })).find((item) => item.title === 'Product page 1')
  const session = await core('create_session', { title: 'Ledger retry' })
  agentBlock = editor.locator(`[data-block-id="${blockId}"]`)
  await core('send_session_message', { sessionId: session.id, text: `edit: ${content.content_id} ${blockId} ${Math.ceil((chars * 90) / 300) + 10}` })
  // Typing starts once the first patch has reached the editor (the block carries the agent's mark).
  await editor.locator(`.pm-agent-block[data-block-id="${blockId}"]`).waitFor({ timeout: 15_000 })
}
if (process.argv.includes('--layers')) {
  const cdp = await page.context().newCDPSession(page)
  const layers = new Promise((resolve) => cdp.on('LayerTree.layerTreeDidChange', (event) => event.layers && resolve(event.layers)))
  await cdp.send('LayerTree.enable')
  await page.keyboard.type('x')
  const list = await layers
  const reasons = {}
  for (const layer of list) {
    const { compositingReasons = [] } = await cdp.send('LayerTree.compositingReasons', { layerId: layer.layerId }).catch(() => ({}))
    const described = layer.backendNodeId ? await cdp.send('DOM.describeNode', { backendNodeId: layer.backendNodeId }).catch(() => null) : null
    const element = described?.node ? `${described.node.nodeName}.${(described.node.attributes ?? []).join(' ').match(/class (\S+)/)?.[1] ?? ''}` : '-'
    const key = `${compositingReasons.join(',') || '(none)'} ${element} ${Math.round(layer.width)}x${Math.round(layer.height)}`
    reasons[key] = (reasons[key] ?? 0) + 1
  }
  console.log('LAYERS', list.length, JSON.stringify(reasons, null, 1))
}

await page.evaluate(() => {
  const samples = (window.__bench = { commit: [], event: [], frames: [] })
  const channel = new MessageChannel()
  let pending = []
  channel.port1.onmessage = () => {
    const now = performance.now()
    for (const start of pending) samples.commit.push(now - start)
    pending = []
  }
  window.addEventListener('keydown', (event) => {
    const start = event.timeStamp
    requestAnimationFrame(() => { pending.push(start); channel.port2.postMessage(0) })
  }, true)
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) if (entry.name === 'keydown' || entry.name === 'keypress' || entry.name === 'input') samples.event.push(entry.duration)
  })
  // WebKit has no Event Timing.
  if (PerformanceObserver.supportedEntryTypes.includes('event')) observer.observe({ type: 'event', durationThreshold: 16, buffered: false })
})
const tracing = process.argv.includes('--trace') && engine === 'chromium'
if (tracing) await browser.startTracing(page, { categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline'] })
const text = 'the quick brown fox jumps over the lazy dog '
for (let i = 0; i < chars; i++) {
  await page.keyboard.type(text[i % text.length])
  await page.waitForTimeout(40 + Math.random() * 60)
}
await page.waitForTimeout(500)
const typing = await page.evaluate(() => window.__bench)
const agentEdits = agentBlock ? ((await agentBlock.textContent())?.match(/\(agent \d+\)/g)?.length ?? 0) : undefined
if (tracing) {
  const raw = await browser.stopTracing()
  if (arg('--trace-out')) (await import('node:fs')).writeFileSync(arg('--trace-out'), raw)
  const { traceEvents } = JSON.parse(raw.toString())
  const totals = new Map()
  for (const event of traceEvents) if (event.ph === 'X' && event.dur) totals.set(event.name, (totals.get(event.name) ?? 0) + event.dur / 1000)
  console.log([...totals].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, v]) => `${(v / chars).toFixed(2)} ms/key ${k}`).join('\n'))
}

// Viewport: pan and zoom over empty canvas, recording every frame interval.
await page.keyboard.press('Escape')
await page.mouse.move(1300, 120)
const recordFrames = () => page.evaluate(() => {
  window.__frames = []
  let last = performance.now()
  const tick = (now) => { window.__frames.push(now - last); last = now; if (window.__frames.length < 100000) window.__raf = requestAnimationFrame(tick) }
  window.__raf = requestAnimationFrame(tick)
})
const stopFrames = () => page.evaluate(() => { cancelAnimationFrame(window.__raf); return window.__frames.slice(1) })
const viewport = {}
for (const [name, zoom] of [['pan', false], ['zoom', true]]) {
  await page.waitForTimeout(500)
  await recordFrames()
  for (let burst = 0; burst < 3; burst++) {
    if (zoom) await page.keyboard.down('Control')
    for (let i = 0; i < 40; i++) {
      await page.mouse.wheel(zoom ? 0 : 12, (i < 20 ? 1 : -1) * (zoom ? 20 : 15))
      await page.waitForTimeout(16)
    }
    if (zoom) await page.keyboard.up('Control')
    await page.waitForTimeout(400) // idle between bursts, so each burst starts a new gesture
  }
  viewport[name] = await stopFrames()
}
// Zoomed out until the whole board is on screen, then pan: every node paints.
await page.keyboard.down('Control')
for (let i = 0; i < 30; i++) await page.mouse.wheel(0, 100)
await page.keyboard.up('Control')
await page.waitForTimeout(800)
await recordFrames()
for (let i = 0; i < 120; i++) {
  await page.mouse.wheel(i < 60 ? 10 : -10, i < 60 ? 6 : -6)
  await page.waitForTimeout(16)
}
viewport.panZoomedOut = await stopFrames()
viewport.zoomLabel = await page.getByRole('status', { name: 'Zoom' }).textContent()
await browser.close()
stop()

const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]?.toFixed(1)
  return { n: sorted.length, median: at(0.5), p95: at(0.95), p99: at(0.99), max: sorted.at(-1)?.toFixed(1), over16: sorted.filter((v) => v > 16).length }
}
const eventBuckets = {}
for (const value of typing.event) eventBuckets[value] = (eventBuckets[value] ?? 0) + 1
const frames = (values) => ({ frames: values.length, dropped: values.filter((v) => v > 20).length, p95: stats(values).p95, max: stats(values).max })
console.log(JSON.stringify({
  engine,
  chars,
  ...(withAgent ? { agentEditsWhileTyping: agentEdits } : {}),
  keydownToCommit: stats(typing.commit),
  eventTimingBuckets: eventBuckets,
  pan: frames(viewport.pan),
  zoom: frames(viewport.zoom),
  panZoomedOut: { ...frames(viewport.panZoomedOut), at: viewport.zoomLabel },
}))
process.exit(0)
