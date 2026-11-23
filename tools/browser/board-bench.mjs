// Board bench on the 2,000-node baseline fixture (#140), in headless Chromium or in the Tauri app
// (WebKitGTK on Linux). Results and how to read them: docs/telemetry.md, "M1.5 baseline (#140)".
//
//   pnpm bench:board [--engine chromium|webkitgtk] [--runs 2] [--skip-build] [--max-load 4]
//
// Both engines load the production UI bundle with tools/browser/board-probe.js in the page and the
// same scratch store: the fixture is seeded once by an optimized dev bridge into a temporary data
// dir, then copied fresh for every run, so the person's data folder and settings are never read.
//   chromium   the bridge serves the store; `vite preview` serves ui/dist with the Tauri IPC shimmed;
//              Playwright drives a 1280 x 800 page.
//   webkitgtk  a release Tauri build (dev-telemetry on, the probe added to a copy of ui/dist) runs on
//              Xvfb; xdotool sends X11 input; the probe reports through `telemetry_log`.
// Gestures per run: open; pan and zoom at 100%; click-to-new-post-it; pan and zoom at 10%; marquee
// 500 + Delete and Ctrl+Z (the closest bulk operations to paste: there is no paste yet); marquee 200
// and drag the selection. Frame interval = time between animation-frame callbacks.
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { loadavg, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const arg = (name, fallback) => {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : fallback
}
const engine = arg('--engine', 'chromium')
const runs = Number(arg('--runs', '2'))
const maxLoad = Number(arg('--max-load', '4'))
const skipBuild = process.argv.includes('--skip-build')
const verbose = process.argv.includes('--verbose')
const debug = (label, value) => { if (verbose) console.error(label, JSON.stringify(value)) }
const targetDir = resolve(root, process.env.CARGO_TARGET_DIR || 'target')
const probePath = join(root, 'tools/browser/board-probe.js')
const WIDTH = 1280
const HEIGHT = 800
const NODES = 2000
const children = new Set()
const track = (child) => { children.add(child); child.on('exit', () => children.delete(child)); return child }
process.on('exit', () => children.forEach((child) => child.kill('SIGTERM')))

// --- build -----------------------------------------------------------------------------------

// The dev bridge exists only with debug assertions; an optimized profile that keeps them in the
// workspace crates (dependencies stay release) seeds 2,000 nodes in about a minute instead of 20.
const BRIDGE_PROFILE = ['--profile', 'bench-bridge', '--config', 'profile.bench-bridge.inherits="release"',
  '--config', 'profile.bench-bridge.debug-assertions=true', '--config', 'profile.bench-bridge.package."*".debug-assertions=false']
const bridgeBin = join(targetDir, 'bench-bridge/morgan')
const appBin = join(targetDir, 'bench-board/morgan-webkitgtk')

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', cwd: root, ...options })
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} exited ${result.status}`)
}

function build() {
  run('pnpm', ['--filter', 'morgan-ui', 'build'])
  run('cargo', ['build', '-q', '-p', 'morgan', '--no-default-features', '--features', 'dev-browser', ...BRIDGE_PROFILE])
  if (engine !== 'webkitgtk') return
  // The probe goes into a copy of the bundle; the product's own bundle and config are unchanged.
  const dist = join(targetDir, 'bench-board/dist')
  cpSync(join(root, 'ui/dist'), dist, { recursive: true })
  cpSync(probePath, join(dist, 'board-probe.js'))
  const index = readFileSync(join(dist, 'index.html'), 'utf8')
  writeFileSync(join(dist, 'index.html'), index.replace('<script type="module"', '<script src="/board-probe.js"></script>\n    <script type="module"'))
  const config = JSON.stringify({ build: { frontendDist: dist, beforeBuildCommand: '' } })
  run('pnpm', ['tauri', 'build', '--no-bundle', '--ci', '--features', 'dev-telemetry', '--config', config, '--', '--locked'])
  cpSync(join(targetDir, 'release/morgan'), appBin)
}

// --- store ---------------------------------------------------------------------------------

const token = randomBytes(32).toString('hex')
const scratch = mkdtempSync(join(tmpdir(), 'morgan-board-bench-'))

/** Starts the bridge on `dataDir`; resolves with its URL once it serves. */
function startBridge(dataDir, extra = []) {
  const bridge = track(spawn(bridgeBin, ['dev-server', '--data-dir', dataDir, ...extra], {
    env: { ...process.env, MORGAN_BROWSER_TOKEN: token, MORGAN_TELEMETRY_DIR: join(dataDir, 'telemetry') }, stdio: ['ignore', 'pipe', 'inherit'],
  }))
  return new Promise((resolve, reject) => {
    bridge.on('exit', (code) => reject(new Error(`bridge exited ${code}`)))
    createInterface({ input: bridge.stdout }).on('line', (line) => {
      if (line.startsWith('MORGAN_BRIDGE_URL=')) resolve({ bridge, url: line.slice('MORGAN_BRIDGE_URL='.length) })
    })
  })
}

async function seed() {
  // --seed-dir reuses a store seeded by an earlier run (it is copied, never written).
  const reuse = arg('--seed-dir')
  if (reuse && existsSync(join(reuse, 'morgan.sqlite3'))) return reuse
  const dir = reuse ?? join(scratch, 'seed')
  const started = Date.now()
  const { bridge } = await startBridge(dir, ['--fixture', 'baseline'])
  const seconds = (Date.now() - started) / 1000
  await new Promise((resolve) => { bridge.once('exit', resolve); bridge.kill('SIGTERM') })
  console.error(`seeded the baseline fixture in ${seconds.toFixed(1)} s`)
  return dir
}

// --- engines -------------------------------------------------------------------------------
// Each engine offers: drain() → probe batch, wheel(point, steps), drag(from, to, steps), click(point),
// key(name), close(). drag on empty canvas is a marquee (the bench holds Shift, which also works). steps are { dx, dy, ctrl } wheel notches, sent about 16 ms apart.

async function chromiumEngine(dataDir) {
  const { chromium } = await import('@playwright/test')
  const { bridge, url } = await startBridge(dataDir)
  const port = process.env.MORGAN_VITE_PORT || '1431'
  const preview = track(spawn('pnpm', ['--filter', 'morgan-ui', 'exec', 'vite', 'preview', '--host', '127.0.0.1', '--port', port, '--strictPort'], {
    cwd: root, env: { ...process.env, MORGAN_BROWSER_TOKEN: token, MORGAN_BRIDGE_URL: url }, stdio: ['ignore', 'pipe', 'inherit'],
  }))
  await new Promise((resolve) => createInterface({ input: preview.stdout }).on('line', (line) => { if (line.includes(port)) resolve() }))
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } })
  await page.addInitScript(() => {
    window.__mbPull = true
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
  await page.addInitScript({ path: probePath })
  await page.goto(`http://127.0.0.1:${port}/`)
  const mouse = page.mouse
  return {
    name: `Chromium ${browser.version()} (Playwright, headless)`,
    async drain() {
      await page.waitForTimeout(200)
      await page.waitForFunction(() => window.__mb?.quiet(), undefined, { polling: 100, timeout: 60_000 })
      return page.evaluate(() => window.__mb.drain())
    },
    async wheel(point, steps) {
      // Ctrl is held through the gesture, as with a ctrl-scroll or a pinch.
      const ctrl = steps.some((step) => step.ctrl)
      await mouse.move(point.x, point.y)
      if (ctrl) await page.keyboard.down('Control')
      for (const { dx, dy } of steps) {
        await mouse.wheel(dx * 50, dy * 50)
        await page.waitForTimeout(16)
      }
      if (ctrl) await page.keyboard.up('Control')
    },
    async drag(from, to, count, shift = false) {
      await mouse.move(from.x, from.y)
      if (shift) await page.keyboard.down('Shift')
      await mouse.down()
      for (let i = 1; i <= count; i++) {
        await mouse.move(from.x + ((to.x - from.x) * i) / count, from.y + ((to.y - from.y) * i) / count)
        await page.waitForTimeout(16)
      }
      await mouse.up()
      if (shift) await page.keyboard.up('Shift')
    },
    click: (point) => mouse.click(point.x, point.y),
    key: (name) => page.keyboard.press(name.replace('ctrl+', 'Control+').replace(/^(\w)$/, (k) => k.toLowerCase())),
    async close() { await browser.close(); preview.kill('SIGTERM'); bridge.kill('SIGTERM') },
  }
}

const xdo = (env, args) => {
  const result = spawnSync('xdotool', args, { env, encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`xdotool ${args.join(' ')}: ${result.stderr}`)
  return result.stdout
}

async function webkitEngine(dataDir) {
  const display = `:${90 + Math.floor(Math.random() * 9)}`
  const xvfb = track(spawn('Xvfb', [display, '-screen', '0', `${WIDTH}x${HEIGHT}x24`, '-nolisten', 'tcp'], { stdio: 'ignore' }))
  for (let i = 0; i < 50 && !existsSync(`/tmp/.X11-unix/X${display.slice(1)}`); i++) await sleep(100)
  const telemetry = join(dataDir, 'telemetry')
  const env = {
    ...process.env, DISPLAY: display, WAYLAND_DISPLAY: '', GDK_BACKEND: 'x11',
    MORGAN_DATA_DIR: dataDir, MORGAN_CONFIG: join(dataDir, 'config.toml'), MORGAN_TELEMETRY_DIR: telemetry,
    XDG_DATA_HOME: join(dataDir, 'xdg-data'), XDG_CACHE_HOME: join(dataDir, 'xdg-cache'), XDG_CONFIG_HOME: join(dataDir, 'xdg-config'),
  }
  // --no-grid measures with the dot grid off (`[canvas] grid = false`), to isolate its cost.
  if (process.argv.includes('--no-grid')) writeFileSync(env.MORGAN_CONFIG, '[canvas]\ngrid = false\n')
  const app = track(spawn(appBin, [], { env, stdio: ['ignore', 'ignore', 'inherit'] }))
  const window = xdo(env, ['search', '--sync', '--onlyvisible', '--name', '^Morgan$']).trim().split('\n')[0]
  // No window manager on Xvfb: place, size and focus the window by hand so keys reach it.
  xdo(env, ['windowmove', window, '0', '0', 'windowsize', window, String(WIDTH), String(HEIGHT)])
  xdo(env, ['windowfocus', '--sync', window])
  let seen = 0
  const batches = []
  const readBatches = () => {
    const files = existsSync(telemetry) ? readdirSync(telemetry).filter((f) => f.endsWith('.jsonl')).sort() : []
    const lines = files.flatMap((f) => readFileSync(join(telemetry, f), 'utf8').split('\n')).filter((l) => l.includes('bench.probe'))
    for (const line of lines.slice(seen)) batches.push(JSON.parse(JSON.parse(line).fields))
    seen = lines.length
  }
  const at = (p) => [String(Math.round(p.x)), String(Math.round(p.y))]
  return {
    name: 'WebKitGTK (Tauri release build, Xvfb, software rendering)',
    async drain() {
      // The probe pushes after a quiet second; wait for one that started after this call.
      const since = Date.now() + 200
      for (let i = 0; i < 300; i++) {
        readBatches()
        const index = batches.findIndex((b) => b.geometry.t > since)
        if (index >= 0) {
          const taken = batches.splice(0, index + 1)
          return merge(taken)
        }
        await sleep(100)
      }
      throw new Error('no probe batch from the Tauri app within 30 s')
    },
    async wheel(point, steps) {
      // xdotool waits 100 ms after a click and 12 ms after a key by default; --delay 0 keeps the
      // notches 16 ms apart. Ctrl is held through the gesture.
      const ctrl = steps.some((step) => step.ctrl)
      const args = ['mousemove', ...at(point), ...(ctrl ? ['keydown', '--delay', '0', 'ctrl'] : [])]
      for (const { dx, dy } of steps) args.push('click', '--delay', '0', dy ? (dy < 0 ? '4' : '5') : (dx < 0 ? '6' : '7'), 'sleep', '0.016')
      xdo(env, [...args, ...(ctrl ? ['keyup', '--delay', '0', 'ctrl'] : [])])
    },
    async drag(from, to, count, shift = false) {
      const args = ['mousemove', ...at(from), ...(shift ? ['keydown', 'shift'] : []), 'mousedown', '1']
      for (let i = 1; i <= count; i++) args.push('mousemove', ...at({ x: from.x + ((to.x - from.x) * i) / count, y: from.y + ((to.y - from.y) * i) / count }), 'sleep', '0.016')
      xdo(env, [...args, 'mouseup', '1', ...(shift ? ['keyup', 'shift'] : [])])
    },
    async click(point) { xdo(env, ['mousemove', ...at(point), 'click', '1']) },
    async key(name) { xdo(env, ['key', name]) },
    async close() { app.kill('SIGTERM'); xvfb.kill('SIGTERM') },
  }
}

// --- gestures ------------------------------------------------------------------------------

const stats = (values) => {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (q) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))]
  return { n: sorted.length, median: at(0.5), p95: at(0.95), over20: sorted.length ? (100 * sorted.filter((v) => v > 20).length) / sorted.length : 0 }
}

const merge = (batches) => {
  const sum = (key) => batches.reduce((total, b) => total + b[key], 0)
  return {
    frames: batches.flatMap((b) => b.frames), changes: batches.flatMap((b) => b.changes), inputs: batches.flatMap((b) => b.inputs),
    viewChanges: sum('viewChanges'), dragChanges: sum('dragChanges'), geometry: batches.at(-1).geometry,
  }
}

/**
 * Sends input and returns what the probe recorded until it settled after that input arrived. Input
 * can reach the WebKitGTK page well after xdotool returns, so this drains until a batch holds an
 * input stamped after `act` started (or gives up after 10 batches).
 */
async function step(ui, act) {
  const start = Date.now()
  await act()
  const actEnd = Date.now()
  const batches = [await ui.drain()]
  const arrived = () => batches.some((b) => b.inputs.some(([t]) => t >= start - 50))
  for (let i = 0; i < 10 && !arrived(); i++) batches.push(await ui.drain())
  if (!arrived()) throw new Error('the page saw no input from this step')
  return { ...merge(batches), actEnd }
}

/** Records one gesture: everything the probe saw from just before `act` until it has settled. */
async function measure(ui, act) {
  await ui.drain()
  const start = Date.now()
  const batch = await step(ui, act)
  const end = batch.actEnd
  // Frames whose callback ran between the first input and 50 ms after the last one.
  const inputs = batch.inputs.map(([t]) => t).filter((t) => t >= start - 5 && t <= end + 5)
  const from = inputs.length ? Math.min(...inputs) : start
  const to = (inputs.length ? Math.max(...inputs) : end) + 50
  return { batch, frames: batch.frames.filter(([t]) => t > from && t <= to).map(([, dt]) => dt) }
}

const check = (ok, message) => { if (!ok) throw new Error(`bench check failed: ${message}`) }

/** Pan or zoom: the frame stats, after checking that the view changed through the gesture. */
async function measureView(ui, name, point, steps) {
  const { batch, frames } = await measure(ui, () => ui.wheel(point, steps))
  // A slow frame coalesces many notches, so only require that the view moved.
  check(batch.viewChanges >= 3, `${name} changed the view in ${batch.viewChanges} frames`)
  // How fast the page received the notches: the median gap between wheel events.
  const wheels = batch.inputs.filter(([, type]) => type === 'wheel').map(([t]) => t)
  const gaps = wheels.slice(1).map((t, i) => t - wheels[i])
  return { ...stats(frames), viewChanges: batch.viewChanges, wheelGapMs: stats(gaps).median }
}

const notches = (count, every, first, ctrl) => Array.from({ length: count }, (_, i) => {
  const sign = Math.floor(i / every) % 2 === 0 ? first : -first
  return { dx: 0, dy: sign, ctrl }
})
// Pan: 120 notches, reversing every 30. Zoom: 120 ctrl notches, reversing every 2 (one notch is
// about a 1.7x zoom step), starting outwards at 100% and inwards at 10% so the view stays near its level.
const PAN = notches(120, 30, 1, false)
const ZOOM_OUT_FIRST = notches(120, 2, 1, true)
const ZOOM_IN_FIRST = notches(120, 2, -1, true)

/** Latency from the input before a node-count change to the frame after the last change in that direction. */
function bulkLatency(batch, sign) {
  const changes = batch.changes.filter((c) => Math.sign(c.delta) === sign)
  if (!changes.length) return null
  const last = changes.at(-1)
  return { ms: last.painted - changes[0].input, count: changes.reduce((sum, c) => sum + c.delta, 0) }
}

/** Navigation start to the painted frame after the node count first reached the board's size. */
async function openBoard(ui) {
  const changes = []
  const full = () => changes.find((c) => c.count >= NODES)
  let batch = { geometry: { nodes: 0 } }
  for (let i = 0; i < 60 && !full(); i++) {
    batch = await ui.drain()
    changes.push(...batch.changes)
  }
  if (!full()) throw new Error(`board opened with ${batch.geometry.nodes} nodes`)
  const origin = batch.geometry.origin
  return { geometry: batch.geometry, open: { ms: full().painted - origin, firstNodesMs: changes[0].painted - origin, nodes: full().count } }
}

/** A bulk edit: waits (up to 10 more quiet periods) for its node-count changes to arrive. */
async function measureBulk(ui, act, sign) {
  const { batch } = await measure(ui, act)
  for (let i = 0; i < 10 && !batch.changes.some((c) => Math.sign(c.delta) === sign); i++) {
    const more = await ui.drain()
    batch.changes.push(...more.changes)
  }
  return bulkLatency(batch, sign)
}

async function runOnce(ui) {
  const { geometry: opened, open } = await openBoard(ui)
  const result = { open }
  debug('opened', opened)
  let geometry = opened
  const centre = geometry.empty[Math.floor(geometry.empty.length / 2)]

  result.pan100 = await measureView(ui, 'pan at 100%', centre, PAN)
  result.zoom100 = await measureView(ui, 'zoom from 100%', centre, ZOOM_OUT_FIRST)

  // Click to new post-it: N, then a click on empty canvas; pointerdown to the frame after the node is in the DOM.
  const creates = []
  geometry = (await ui.drain()).geometry
  for (const point of geometry.empty.slice(0, 5)) {
    const { batch } = await measure(ui, async () => { await ui.key('n'); await ui.click(point) })
    const created = batch.changes.find((c) => c.delta > 0)
    debug('click to node', { point, inputs: batch.inputs.filter(([, type]) => type !== 'pointermove'), changes: batch.changes, nodes: batch.geometry.nodes, selected: batch.geometry.selected })
    if (created) creates.push(created.painted - created.input)
    // Leave the grid as it was: stop editing, then archive the new post-it (it stays selected).
    await step(ui, () => ui.key('Escape'))
    await step(ui, () => ui.key('Delete'))
  }
  result.clickToNode = { ...stats(creates), samples: creates }
  check(creates.length === 5, `${creates.length} of 5 clicks created a post-it`)
  geometry = (await ui.drain()).geometry
  check(geometry.nodes === NODES, `${geometry.nodes} nodes after archiving the new post-its`)

  // Zoom out to 10% around the top-left corner, so the first rows of the grid stay on screen.
  geometry = (await step(ui, () => ui.wheel({ x: 60, y: 110 }, Array.from({ length: 30 }, () => ({ dx: 0, dy: 1, ctrl: true }))))).geometry
  debug('at 10%', geometry)
  result.zoomedTo = geometry.zoom
  check(geometry.zoom === '10%', `zoomed out to ${geometry.zoom}`)
  const centre10 = geometry.empty[Math.floor(geometry.empty.length / 2)]
  result.pan10 = await measureView(ui, 'pan at 10%', centre10, PAN)
  result.zoom10 = await measureView(ui, 'zoom from 10%', centre10, ZOOM_IN_FIRST)

  // Bulk: marquee 500, Delete (archive), Ctrl+Z (restore). There is no paste or duplicate yet.
  geometry = (await ui.drain()).geometry
  if (!geometry.marquee500) throw new Error('fewer than 500 nodes for the marquee')
  const marquee500 = geometry.marquee500
  geometry = (await step(ui, () => ui.drag(marquee500.from, marquee500.to, 20, true))).geometry
  debug('after marquee 500', geometry)
  result.selected500 = geometry.selected
  check(geometry.selected === 500, `marquee selected ${geometry.selected} of 500`)
  result.delete500 = await measureBulk(ui, () => ui.key('Delete'), -1)
  result.restore500 = await measureBulk(ui, () => ui.key('ctrl+z'), 1)
  check(result.delete500?.count === -500 && result.restore500?.count === 500, `delete ${result.delete500?.count}, restore ${result.restore500?.count}`)
  await step(ui, () => ui.key('Escape'))

  // Drag a 200-node selection: 60 pointer moves 16 ms apart.
  geometry = (await ui.drain()).geometry
  debug('before marquee 200', geometry)
  const marquee200 = geometry.marquee200
  geometry = (await step(ui, () => ui.drag(marquee200.from, marquee200.to, 20, true))).geometry
  debug('after marquee 200', geometry)
  result.selected200 = geometry.selected
  check(geometry.selected === 200, `marquee selected ${geometry.selected} of 200`)
  if (!geometry.selectedCentre) throw new Error('no selected node to drag')
  const from = geometry.selectedCentre
  const drag = await measure(ui, () => ui.drag(from, { x: from.x + 180, y: from.y + 120 }, 60))
  result.drag200 = stats(drag.frames)
  const moved = drag.batch.geometry.selectedCentre
  result.dragMoved = moved && { dx: moved.x - from.x, dy: moved.y - from.y, selected: drag.batch.geometry.selected, offsetFrames: drag.batch.dragChanges }
  check(result.dragMoved && Math.abs(result.dragMoved.dx - 180) <= 4 && Math.abs(result.dragMoved.dy - 120) <= 4 && result.dragMoved.selected === 200, `drag moved ${JSON.stringify(result.dragMoved)}`)
  return result
}

// --- main ----------------------------------------------------------------------------------

/** Waits up to 10 minutes for the 1-minute load average to fall under --max-load. */
async function waitForQuiet() {
  for (let i = 0; i < 60 && loadavg()[0] >= maxLoad; i++) {
    console.error(`load ${loadavg()[0].toFixed(2)} >= ${maxLoad}, waiting`)
    await sleep(10_000)
  }
  if (loadavg()[0] >= maxLoad) throw new Error(`load ${loadavg()[0].toFixed(2)} stayed over ${maxLoad}; not measuring`)
  return loadavg()[0]
}

if (!skipBuild) build()
const seeded = await seed()
const results = []
for (let index = 0; index < runs; index++) {
  const dataDir = join(scratch, `run-${index}`)
  cpSync(seeded, dataDir, { recursive: true })
  mkdirSync(join(dataDir, 'telemetry'), { recursive: true })
  const loadBefore = await waitForQuiet()
  const ui = await (engine === 'webkitgtk' ? webkitEngine : chromiumEngine)(dataDir)
  try {
    const result = await runOnce(ui)
    results.push({ engine: ui.name, run: index + 1, loadBefore: +loadBefore.toFixed(2), loadAfter: +loadavg()[0].toFixed(2), ...result })
    console.log(JSON.stringify(results.at(-1)))
  } finally {
    await ui.close()
  }
}

const fmt = (s) => `${s.median?.toFixed(1)} / ${s.p95?.toFixed(1)} ms, ${s.over20.toFixed(0)}% > 20 ms (n ${s.n})${s.wheelGapMs === undefined ? '' : `, wheel every ${s.wheelGapMs.toFixed(0)} ms`}`
for (const r of results) {
  console.log(`\n${r.engine}, run ${r.run}, load ${r.loadBefore} → ${r.loadAfter}`)
  console.log(`  open              ${r.open.ms.toFixed(0)} ms to ${r.open.nodes} nodes painted (first nodes ${r.open.firstNodesMs.toFixed(0)} ms)`)
  for (const key of ['pan100', 'zoom100', 'pan10', 'zoom10', 'drag200']) console.log(`  ${key.padEnd(17)} ${fmt(r[key])}`)
  console.log(`  click to node     median ${r.clickToNode.median?.toFixed(1)} ms, samples ${r.clickToNode.samples.map((v) => v.toFixed(0)).join(', ')}`)
  console.log(`  delete 500        ${r.delete500?.ms.toFixed(0)} ms (${r.delete500?.count}), selected ${r.selected500}`)
  console.log(`  restore 500       ${r.restore500?.ms.toFixed(0)} ms (${r.restore500?.count})`)
  console.log(`  drag selection    selected ${r.selected200}, moved ${JSON.stringify(r.dragMoved)}, zoom ${r.zoomedTo}`)
}
process.exit(0)
