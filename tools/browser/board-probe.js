// Board bench probe (#140). Runs in the page before any app script: Chromium gets it from
// addInitScript; the Tauri app gets it as a <script> in a copy of the production bundle
// (tools/browser/board-bench.mjs --engine webkitgtk). It only observes; the bench drives input
// from outside the page and slices what the probe recorded by wall-clock windows, so both
// engines run the same measurement code.
//
// Recorded continuously, as epoch milliseconds (performance.timeOrigin + performance.now(), the
// clock the bench reads with Date.now()):
//   frames   [t, interval] per animation frame callback
//   changes  each change in the number of nodes in the DOM: { t, delta, count, input, painted },
//            where input is the last pointerdown or keydown before it and painted the frame after
//            the change was painted (two rAFs)
//   inputs   [t, type] for wheel, pointer down/move/up and keydown
// window.__mb.drain() returns everything recorded since the last drain plus the current
// geometry; window.__mb.quiet() is true after a second without input or node-count changes. In the Tauri app (no remote evaluation) the probe drains itself after every quiet
// period and sends the batch as a `bench.probe` dev-telemetry event through `telemetry_log`.
(() => {
  if (window.__mb) return

  const now = () => performance.timeOrigin + performance.now()
  // Every component is listed in the board's hidden index (#151), mounted in the DOM or drawn on the canvas.
  const nodes = () => document.querySelectorAll('[data-board-item]')
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve))
  const record = { frames: [], changes: [], inputs: [], viewChanges: 0, dragChanges: 0 }
  const lastInput = { t: 0, pointerOrKey: 0 }

  for (const type of ['wheel', 'pointerdown', 'pointermove', 'pointerup', 'keydown']) {
    // Stamped on dispatch, not from event.timeStamp: WebKitGTK may take that from the X server clock.
    window.addEventListener(type, () => {
      const t = now()
      lastInput.t = t
      if (type === 'pointerdown' || type === 'keydown') lastInput.pointerOrKey = t
      record.inputs.push([Math.round(t), type])
    }, { capture: true, passive: true })
  }

  // Frames in which the view (the world's transform) or the selection drag offset changed, so the
  // bench can tell a gesture that moved something from one that did nothing.
  let last = 0
  let view = ''
  let offset = ''
  const tick = (stamp) => {
    const t = performance.timeOrigin + stamp
    if (last) record.frames.push([Math.round(t * 10) / 10, Math.round((t - last) * 100) / 100])
    last = t
    const world = document.querySelector('.board__world')
    if (world && world.style.transform !== view) { view = world.style.transform; record.viewChanges++ }
    const drag = world?.style.getPropertyValue('--selection-x') ?? ''
    if (drag !== offset) { offset = drag; record.dragChanges++ }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)

  let count = 0
  const observer = new MutationObserver(() => {
    const next = nodes().length
    if (next === count) return
    const change = { t: Math.round(now()), delta: next - count, count: next, input: Math.round(lastInput.pointerOrKey) }
    count = next
    record.changes.push(change)
    void frame().then(frame).then(() => { change.painted = Math.round(now() * 10) / 10 })
  })
  const watch = () => observer.observe(document.documentElement, { subtree: true, childList: true })
  if (document.documentElement) watch()
  else document.addEventListener('readystatechange', watch, { once: true })

  const centre = (rect) => ({ x: Math.round((rect.left + rect.right) / 2), y: Math.round((rect.top + rect.bottom) / 2) })
  // Nodes in reading order (rows share one top edge), so "the first N" is a rectangle of whole rows.
  // Screen rectangles from each item's world geometry and the world's transform.
  const screenRects = () => {
    const world = document.querySelector('.board__world')
    const board = document.querySelector('.board')?.getBoundingClientRect()
    const match = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(world?.style.transform ?? '')
    if (!match || !board) return []
    const [tx, ty, s] = match.slice(1).map(Number)
    return [...nodes()].map((el) => {
      const d = el.dataset
      const left = board.left + tx + Number(d.x) * s
      const top = board.top + ty + Number(d.y) * s
      return { id: d.boardItem, left, top, right: left + Number(d.w) * s, bottom: top + Number(d.h) * s, selected: el.hasAttribute('data-selected') }
    })
  }
  const rowMajor = () => screenRects().sort((a, b) => a.top - b.top || a.left - b.left)
  // A screen rectangle from empty canvas just above-left of the first `size` nodes to past their far corner.
  const marquee = (rects, size) => {
    const picked = rects.slice(0, size)
    if (picked.length < size) return null
    const left = Math.min(...picked.map((r) => r.left))
    const top = Math.min(...picked.map((r) => r.top))
    const right = Math.max(...picked.map((r) => r.right))
    const bottom = Math.max(...picked.map((r) => r.bottom))
    return { from: { x: Math.round(left - 4), y: Math.round(top - 4) }, to: { x: Math.round(right + 2), y: Math.round(bottom + 2) } }
  }
  // Empty canvas points spread over the viewport, for wheel and click input.
  const emptyPoints = (wanted) => {
    const found = []
    const rects = screenRects()
    const onItem = (x, y) => rects.some((r) => x >= r.left - 4 && x <= r.right + 4 && y >= r.top - 4 && y <= r.bottom + 4)
    // Connections are drawn on the canvas (#151): keep clear of the line between their items' centres.
    const byId = new Map(rects.map((r) => [r.id, r]))
    const segments = [...document.querySelectorAll('[data-edge-item]')].flatMap((el) => {
      const a = byId.get(el.dataset.from)
      const b = byId.get(el.dataset.to)
      return a && b ? [[centre(a), centre(b)]] : []
    })
    const nearLine = (x, y) => segments.some(([a, b]) => {
      const dx = b.x - a.x
      const dy = b.y - a.y
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)))
      return Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)) < 12
    })
    for (let y = 140; y < innerHeight - 80; y += 40) {
      for (let x = 80; x < innerWidth - 80; x += 60) {
        const el = document.elementFromPoint(x, y)
        if (!el?.closest('.board') || onItem(x, y) || nearLine(x, y) || el.closest('[data-node-id], [data-board-chrome], button, input, textarea, [contenteditable], svg path, svg text')) continue
        found.push({ x, y })
      }
    }
    const step = Math.max(1, Math.floor(found.length / wanted))
    return found.filter((_, index) => index % step === 0).slice(0, wanted)
  }

  const geometry = () => {
    const rects = rowMajor()
    const selected = rects.find((rect) => rect.selected)
    return {
      t: Math.round(now()),
      origin: Math.round(performance.timeOrigin),
      nodes: rects.length,
      selected: document.querySelectorAll('[data-board-item][data-selected]').length,
      zoom: document.querySelector('[aria-label="Zoom"]')?.textContent?.trim() ?? '',
      viewport: { width: innerWidth, height: innerHeight },
      marquee200: marquee(rects, 200),
      marquee500: marquee(rects, 500),
      selectedCentre: selected ? centre(selected) : null,
      empty: emptyPoints(12),
    }
  }

  const drain = () => {
    const batch = { frames: record.frames, changes: record.changes.filter((c) => c.painted), inputs: record.inputs, viewChanges: record.viewChanges, dragChanges: record.dragChanges, geometry: geometry() }
    record.frames = []
    record.inputs = []
    record.viewChanges = 0
    record.dragChanges = 0
    record.changes = record.changes.filter((c) => !c.painted)
    return batch
  }

  // A second without input or node-count changes, and every change painted.
  const quiet = () => {
    const t = now()
    const lastChange = record.changes.at(-1)?.t ?? 0
    return t - lastInput.t >= 1000 && t - lastChange >= 1000 && record.changes.every((c) => c.painted)
  }

  window.__mb = { drain, geometry, quiet }

  // Tauri: push a batch once things are quiet after new input or node-count changes, and every
  // 5 s otherwise (so a bench waiting on a step that did nothing still hears from the page).
  const invoke = () => window.__TAURI_INTERNALS__?.invoke
  if (window.__mbPull) return
  let lastPush = now()
  setInterval(() => {
    const t = now()
    const fresh = record.inputs.length > 0 || record.changes.length > 0
    if (!invoke() || count === 0 || !quiet() || t - lastPush < (fresh ? 1000 : 5000)) return
    lastPush = t
    void invoke()('telemetry_log', { events: [{ name: 'bench.probe', fields: drain() }] }).catch(() => undefined)
  }, 250)
})()
