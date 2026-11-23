import { createActor, SimulatedClock } from 'xstate'
import { describe, expect, it } from 'vitest'
import { MAX_SCALE, MIN_SCALE, screenToWorld, viewportMachine } from './viewport'

function start(view = { x: 0, y: 0, scale: 1 }) {
  const actor = createActor(viewportMachine, { input: { view } })
  actor.start()
  return actor
}

const view = (actor: ReturnType<typeof start>) => actor.getSnapshot().context.view

describe('viewport machine', () => {
  it('pans when the wheel scrolls without a modifier', () => {
    const actor = start()
    actor.send({ type: 'WHEEL', dx: 30, dy: -20, zoom: false, px: 0, py: 0 })
    expect(view(actor)).toEqual({ x: -30, y: 20, scale: 1 })
  })

  it('zooms around the cursor: the world point under it stays put', () => {
    const actor = start({ x: 100, y: 50, scale: 1 })
    const before = screenToWorld(view(actor), 400, 300)
    actor.send({ type: 'WHEEL', dx: 0, dy: -100, zoom: true, px: 400, py: 300 })
    expect(view(actor).scale).toBeGreaterThan(1)
    const after = screenToWorld(view(actor), 400, 300)
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
  })

  it('resets zoom to 100% around a point, keeping the world point under it', () => {
    const actor = start({ x: 100, y: 50, scale: 2.5 })
    const before = screenToWorld(view(actor), 400, 300)
    actor.send({ type: 'RESET_ZOOM', px: 400, py: 300 })
    expect(view(actor).scale).toBe(1)
    const after = screenToWorld(view(actor), 400, 300)
    expect(after.x).toBeCloseTo(before.x)
    expect(after.y).toBeCloseTo(before.y)
  })

  it('clamps zoom to 10%–400%', () => {
    const actor = start()
    for (let i = 0; i < 50; i++) actor.send({ type: 'WHEEL', dx: 0, dy: -500, zoom: true, px: 0, py: 0 })
    expect(view(actor).scale).toBe(MAX_SCALE)
    for (let i = 0; i < 50; i++) actor.send({ type: 'WHEEL', dx: 0, dy: 500, zoom: true, px: 0, py: 0 })
    expect(view(actor).scale).toBe(MIN_SCALE)
  })

  it('pans by a screen delta (the Hand tool drives it)', () => {
    const actor = start()
    actor.send({ type: 'PAN_BY', dx: 50, dy: 20 })
    expect(view(actor)).toEqual({ x: 50, y: 20, scale: 1 })
  })

  it('switches tools from the toolbar and the keyboard', () => {
    const actor = start()
    expect(actor.getSnapshot().context.tool).toBe('pointer')
    actor.send({ type: 'SELECT_TOOL', tool: 'hand' })
    expect(actor.getSnapshot().context.tool).toBe('hand')
    actor.send({ type: 'SELECT_TOOL', tool: 'pointer' })
    expect(actor.getSnapshot().context.tool).toBe('pointer')
  })
})

it('places one node in world coordinates and returns to the pointer', () => {
  const actor = start({ x: 30, y: -10, scale: 2 })
  const placements: unknown[] = []
  actor.on('placeNode', (event) => placements.push(event))
  actor.send({ type: 'SELECT_TOOL', tool: 'postit' })
  actor.send({ type: 'CANVAS_CLICK', px: 90, py: 70 })
  actor.send({ type: 'CANVAS_CLICK', px: 100, py: 80 })
  expect(placements).toEqual([{ type: 'placeNode', kind: 'postit', x: 30, y: 40 }])
  expect(actor.getSnapshot().context.tool).toBe('pointer')
})

it('cancels placement with Escape and does not place while holding Space', () => {
  const actor = start()
  const placements: unknown[] = []
  actor.on('placeNode', (event) => placements.push(event))
  actor.send({ type: 'SELECT_TOOL', tool: 'doc' })
  actor.send({ type: 'SPACE_DOWN' })
  actor.send({ type: 'CANVAS_CLICK', px: 0, py: 0 })
  actor.send({ type: 'SPACE_UP' })
  actor.send({ type: 'ESCAPE' })
  actor.send({ type: 'CANVAS_CLICK', px: 0, py: 0 })
  expect(placements).toEqual([])
})

it('emits a mode toggle intent only for a quick Space tap without a pan', () => {
  const clock = new SimulatedClock()
  const actor = createActor(viewportMachine, { clock, input: { view: { x: 0, y: 0, scale: 1 } } }).start()
  const taps: unknown[] = []
  actor.on('spaceTap', (event) => taps.push(event))
  actor.send({ type: 'SPACE_DOWN' })
  clock.increment(100)
  actor.send({ type: 'SPACE_UP' })
  expect(taps).toEqual([{ type: 'spaceTap' }])

  actor.send({ type: 'SPACE_DOWN' })
  clock.increment(250)
  expect(actor.getSnapshot().context.spaceHeld).toBe(true)
  actor.send({ type: 'SPACE_UP' })
  expect(taps).toHaveLength(1)

  actor.send({ type: 'SPACE_DOWN' })
  actor.send({ type: 'SPACE_USED' })
  actor.send({ type: 'SPACE_UP' })
  expect(taps).toHaveLength(1)

  actor.send({ type: 'SPACE_DOWN' })
  actor.send({ type: 'SPACE_CANCEL' })
  actor.send({ type: 'SPACE_UP' })
  expect(taps).toHaveLength(1)
  expect(actor.getSnapshot().context.spaceHeld).toBe(false)
})

describe('session tool', () => {
  it('places a session node on a canvas click, then returns to the pointer', () => {
    const actor = start()
    const placed: unknown[] = []
    actor.on('placeNode', (event) => placed.push(event))
    actor.send({ type: 'SELECT_TOOL', tool: 'session' })
    actor.send({ type: 'CANVAS_CLICK', px: 50, py: 40 })
    expect(placed).toEqual([{ type: 'placeNode', kind: 'session', x: 50, y: 40 }])
    expect(actor.getSnapshot().context.tool).toBe('pointer')
  })

  it('the Shape tool keeps the last type, shows a draft only while it is the tool, and places once (#155)', () => {
    const actor = start()
    const placed: unknown[] = []
    actor.on('placeShape', (event) => placed.push(event))
    actor.send({ type: 'SHAPE_DRAFT', box: { x: 0, y: 0, w: 50, h: 50 } })
    expect(actor.getSnapshot().context.shapeDraft).toBeNull()
    actor.send({ type: 'SELECT_SHAPE', shape: 'ellipse' })
    expect(actor.getSnapshot().context).toMatchObject({ tool: 'shape', shape: 'ellipse' })
    actor.send({ type: 'SHAPE_DRAFT', box: { x: 0, y: 0, w: 50, h: 50 } })
    expect(actor.getSnapshot().context.shapeDraft).toEqual({ shape: 'ellipse', x: 0, y: 0, w: 50, h: 50 })
    actor.send({ type: 'ESCAPE' })
    expect(actor.getSnapshot().context).toMatchObject({ tool: 'pointer', shape: 'ellipse', shapeDraft: null })
    actor.send({ type: 'SHAPE_PLACE', box: { x: 1, y: 2, w: 3, h: 4 } })
    expect(placed).toEqual([])
    actor.send({ type: 'SELECT_TOOL', tool: 'shape' })
    actor.send({ type: 'SHAPE_PLACE', box: { x: 1, y: 2, w: 40, h: 50 } })
    expect(placed).toEqual([{ type: 'placeShape', shape: 'ellipse', x: 1, y: 2, w: 40, h: 50 }])
    expect(actor.getSnapshot().context.tool).toBe('pointer')
  })
})
