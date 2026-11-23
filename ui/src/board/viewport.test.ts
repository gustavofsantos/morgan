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

  it('leaves a drag on empty canvas to the marquee with the pointer tool, and pans with the comment tool', () => {
    const actor = start()
    actor.send({ type: 'POINTER_DOWN', px: 10, py: 10, button: 0, target: 'canvas' })
    expect(actor.getSnapshot().matches({ gesture: 'idle' })).toBe(true)
    actor.send({ type: 'SELECT_TOOL', tool: 'comment' })
    actor.send({ type: 'POINTER_DOWN', px: 10, py: 10, button: 0, target: 'canvas' })
    expect(actor.getSnapshot().matches({ gesture: 'panning' })).toBe(true)
    actor.send({ type: 'POINTER_MOVE', px: 60, py: 30 })
    actor.send({ type: 'POINTER_UP' })
    expect(view(actor)).toEqual({ x: 50, y: 20, scale: 1 })
    expect(actor.getSnapshot().matches({ gesture: 'idle' })).toBe(true)
  })

  it('does not pan when the pointer tool presses on a node', () => {
    const actor = start()
    actor.send({ type: 'POINTER_DOWN', px: 10, py: 10, button: 0, target: 'node' })
    actor.send({ type: 'POINTER_MOVE', px: 60, py: 30 })
    expect(view(actor)).toEqual({ x: 0, y: 0, scale: 1 })
  })

  it('reserves shift-drag on empty canvas for selection', () => {
    const actor = start()
    actor.send({ type: 'POINTER_DOWN', px: 0, py: 0, button: 0, target: 'canvas', shift: true })
    actor.send({ type: 'POINTER_MOVE', px: 60, py: 30 })
    expect(view(actor)).toEqual({ x: 0, y: 0, scale: 1 })
  })

  it('pans from anywhere with the hand tool, the middle button, or while space is held', () => {
    const hand = start()
    hand.send({ type: 'SELECT_TOOL', tool: 'hand' })
    hand.send({ type: 'POINTER_DOWN', px: 0, py: 0, button: 0, target: 'node' })
    hand.send({ type: 'POINTER_MOVE', px: 5, py: 5 })
    expect(view(hand)).toMatchObject({ x: 5, y: 5 })

    const middle = start()
    middle.send({ type: 'POINTER_DOWN', px: 0, py: 0, button: 1, target: 'node' })
    middle.send({ type: 'POINTER_MOVE', px: 7, py: 0 })
    expect(view(middle)).toMatchObject({ x: 7 })

    const space = start()
    space.send({ type: 'SPACE_DOWN' })
    space.send({ type: 'POINTER_DOWN', px: 0, py: 0, button: 0, target: 'node' })
    space.send({ type: 'POINTER_MOVE', px: 0, py: 9 })
    expect(view(space)).toMatchObject({ y: 9 })
  })

  it('switches tools from the toolbar and the keyboard', () => {
    const actor = start()
    expect(actor.getSnapshot().context.tool).toBe('pointer')
    actor.send({ type: 'SELECT_TOOL', tool: 'hand' })
    expect(actor.getSnapshot().context.tool).toBe('hand')
    actor.send({ type: 'SELECT_TOOL', tool: 'pointer' })
    expect(actor.getSnapshot().context.tool).toBe('pointer')
  })

  it('cancels a pan without moving further when the pointer is lost', () => {
    const actor = start()
    actor.send({ type: 'SELECT_TOOL', tool: 'hand' })
    actor.send({ type: 'POINTER_DOWN', px: 0, py: 0, button: 0, target: 'canvas' })
    actor.send({ type: 'POINTER_MOVE', px: 10, py: 0 })
    actor.send({ type: 'POINTER_CANCEL' })
    actor.send({ type: 'POINTER_MOVE', px: 99, py: 0 })
    expect(view(actor)).toMatchObject({ x: 10 })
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
  actor.send({ type: 'POINTER_DOWN', px: 0, py: 0, button: 0, target: 'node' })
  actor.send({ type: 'POINTER_MOVE', px: 5, py: 10 })
  actor.send({ type: 'POINTER_UP' })
  actor.send({ type: 'SPACE_UP' })
  expect(view(actor)).toEqual({ x: 5, y: 10, scale: 1 })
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
})
