// The tools on the shared contract (#152), and which tool takes a press. No DOM: tools see points,
// hits and keys, and drive the board's machines.
import { describe, expect, it } from 'vitest'
import { createActor } from 'xstate'
import { createBoardView } from '../boardView'
import { connectionsMachine } from '../connections'
import type { OpenBoard } from '../openBoard'
import type { Hit } from '../render/hit'
import { createSceneStore } from '../scene/store'
import { selectionMachine } from '../selection'
import { viewportMachine } from '../viewport'
import { NO_KEYS, type ToolPoint } from './contract'
import { routePress } from './route'
import { shapeTool } from './shapeTool'
import { connectionTool, handTool, nudgeFor, placeTool, pointerTool } from './tools'

// The Summer sale launch board: the checklist and a note.
function launchBoard(): OpenBoard {
  const scene = createSceneStore({ write: () => new Promise(() => undefined) })
  scene.load({
    b1: { type: 'board', title: 'Summer sale launch' },
    n1: { type: 'node', kind: 'doc', content_id: 'c-checklist', x: 0, y: 0, w: 290, h: 230, mode: 'minimized', z: 'a0' },
    n2: { type: 'node', kind: 'postit', content_id: 'c-note', x: 400, y: 0, w: 180, h: 150, mode: 'minimized', z: 'a1' },
  }, 0)
  return { id: 'b1', scene, view: createBoardView(scene, 'b1') } as unknown as OpenBoard
}

const at = (x: number, y: number): ToolPoint => ({ screen: { x, y }, world: { x, y } })
const canvas: Hit = { kind: 'canvas' }
const machines = () => {
  const viewport = createActor(viewportMachine, { input: { view: { x: 0, y: 0, scale: 1 } } }).start()
  const selection = createActor(selectionMachine).start()
  const connections = createActor(connectionsMachine).start()
  return { viewport, selection, connections, board: launchBoard() }
}

describe('routing a press', () => {
  it('pans with the middle button or a held Space whatever the tool', () => {
    expect(routePress({ tool: 'postit', hit: canvas, button: 1, spaceHeld: false })).toBe('hand')
    expect(routePress({ tool: 'pointer', hit: { kind: 'node', id: 'n1' }, button: 0, spaceHeld: true })).toBe('hand')
  })
  it('gives each tool what it takes', () => {
    const node: Hit = { kind: 'node', id: 'n1' }
    const edge: Hit = { kind: 'edge', id: 'e1' }
    expect(routePress({ tool: 'pointer', hit: canvas, button: 0, spaceHeld: false })).toBe('pointer')
    expect(routePress({ tool: 'pointer', hit: edge, button: 0, spaceHeld: false })).toBeNull()
    expect(routePress({ tool: 'hand', hit: node, button: 0, spaceHeld: false })).toBe('hand')
    expect(routePress({ tool: 'connection', hit: node, button: 0, spaceHeld: false })).toBe('connection')
    expect(routePress({ tool: 'connection', hit: canvas, button: 0, spaceHeld: false })).toBeNull()
    expect(routePress({ tool: 'comment', hit: canvas, button: 0, spaceHeld: false })).toBe('hand')
    expect(routePress({ tool: 'comment', hit: node, button: 0, spaceHeld: false })).toBeNull()
    expect(routePress({ tool: 'doc', hit: canvas, button: 0, spaceHeld: false })).toBe('place')
    expect(routePress({ tool: 'session', hit: node, button: 0, spaceHeld: false })).toBeNull()
    expect(routePress({ tool: 'pointer', hit: node, button: 2, spaceHeld: false })).toBeNull()
  })
})

describe('Pointer tool', () => {
  it('selects, drags and marquee-selects through the selection machine', () => {
    const { selection, board } = machines()
    const moves: unknown[] = []
    selection.on('moveNodes', (event) => moves.push(event.delta))
    const tool = createActor(pointerTool, { input: { selection, board } }).start()
    tool.send({ type: 'tool.down', at: at(10, 10), hit: { kind: 'node', id: 'n1' }, keys: NO_KEYS })
    tool.send({ type: 'tool.move', at: at(30, 10), keys: NO_KEYS })
    tool.send({ type: 'tool.up', at: at(30, 10), hit: { kind: 'node', id: 'n1' }, keys: NO_KEYS })
    expect(moves).toEqual([{ x: 20, y: 0 }])
    tool.send({ type: 'tool.down', at: at(-10, -10), hit: canvas, keys: NO_KEYS })
    tool.send({ type: 'tool.move', at: at(450, 50), keys: NO_KEYS })
    tool.send({ type: 'tool.up', at: at(450, 50), hit: canvas, keys: NO_KEYS })
    expect(selection.getSnapshot().context.ids).toEqual(['n1', 'n2'])
  })
  it('resizes from a handle and nudges with the arrow keys', () => {
    const { selection, board } = machines()
    const events: unknown[] = []
    selection.on('resizeNodes', (event) => events.push(event.items[0].box))
    selection.on('nudgeNodes', (event) => events.push(event.delta))
    selection.on('moveNodes', (event) => events.push(event.delta))
    const tool = createActor(pointerTool, { input: { selection, board } }).start()
    tool.send({ type: 'tool.down', at: at(290, 230), hit: { kind: 'handle', id: 'n1', handle: 'se' }, keys: NO_KEYS })
    tool.send({ type: 'tool.up', at: at(300, 240), hit: canvas, keys: NO_KEYS })
    tool.send({ type: 'tool.key', key: 'ArrowRight', keys: { shift: true, alt: false } })
    tool.send({ type: 'tool.key', key: 'x', keys: NO_KEYS })
    expect(events).toEqual([{ x: 0, y: 0, w: 300, h: 240 }, { x: 10, y: 0 }])
    tool.send({ type: 'tool.down', at: at(10, 10), hit: { kind: 'node', id: 'n2' }, keys: NO_KEYS })
    tool.send({ type: 'tool.cancel' })
    expect(selection.getSnapshot().matches('idle')).toBe(true)
  })
  it('scales the whole selection from a handle of its box (#158)', () => {
    const { selection, board } = machines()
    const items: unknown[] = []
    selection.on('resizeNodes', (event) => items.push(...event.items))
    selection.send({ type: 'SELECT', ids: ['n1', 'n2'] })
    const tool = createActor(pointerTool, { input: { selection, board } }).start()
    // The box is 580 × 230; dragging its right edge 580 px doubles its width.
    tool.send({ type: 'tool.down', at: at(580, 100), hit: { kind: 'handle', id: 'n1', handle: 'e' }, keys: NO_KEYS })
    tool.send({ type: 'tool.up', at: at(1160, 100), hit: canvas, keys: NO_KEYS })
    expect(items).toEqual([
      { id: 'n1', mode: 'minimized', box: { x: 0, y: 0, w: 580, h: 230 } },
      { id: 'n2', mode: 'minimized', box: { x: 800, y: 0, w: 360, h: 150 } },
    ])
    expect(selection.getSnapshot().context.ids).toEqual(['n1', 'n2'])
  })
  it('steps 1 board px with an arrow, 10 with Shift', () => {
    expect(nudgeFor('ArrowUp', false)).toEqual({ x: 0, y: -1 })
    expect(nudgeFor('ArrowLeft', true)).toEqual({ x: -10, y: 0 })
    expect(nudgeFor('Enter', false)).toBeUndefined()
  })
})

describe('Hand tool', () => {
  it('pans by the pointer delta, marks Space as held, and stops on release or cancel', () => {
    const { viewport } = machines()
    const tool = createActor(handTool, { input: { viewport } }).start()
    viewport.send({ type: 'SPACE_DOWN' })
    tool.send({ type: 'tool.down', at: at(10, 10), hit: canvas, keys: NO_KEYS })
    expect(viewport.getSnapshot().matches({ space: 'held' })).toBe(true)
    tool.send({ type: 'tool.move', at: at(60, 30), keys: NO_KEYS })
    tool.send({ type: 'tool.move', at: at(70, 30), keys: NO_KEYS })
    expect(viewport.getSnapshot().context.view).toEqual({ x: 60, y: 20, scale: 1 })
    tool.send({ type: 'tool.cancel' })
    tool.send({ type: 'tool.move', at: at(99, 99), keys: NO_KEYS })
    expect(viewport.getSnapshot().context.view).toEqual({ x: 60, y: 20, scale: 1 })
    expect(tool.getSnapshot().matches('idle')).toBe(true)
  })
})

describe('placement tool', () => {
  it('places on a click, and nothing after a drag', () => {
    const { viewport } = machines()
    const placed: unknown[] = []
    viewport.on('placeNode', (event) => placed.push(event))
    const tool = createActor(placeTool, { input: { viewport } }).start()
    viewport.send({ type: 'SELECT_TOOL', tool: 'postit' })
    tool.send({ type: 'tool.down', at: at(100, 100), hit: canvas, keys: NO_KEYS })
    tool.send({ type: 'tool.move', at: at(150, 100), keys: NO_KEYS })
    tool.send({ type: 'tool.up', at: at(150, 100), hit: canvas, keys: NO_KEYS })
    expect(placed).toEqual([])
    tool.send({ type: 'tool.down', at: at(100, 100), hit: canvas, keys: NO_KEYS })
    tool.send({ type: 'tool.move', at: at(101, 100), keys: NO_KEYS })
    tool.send({ type: 'tool.up', at: at(101, 100), hit: canvas, keys: NO_KEYS })
    expect(placed).toEqual([{ type: 'placeNode', kind: 'postit', x: 101, y: 100 }])
    tool.send({ type: 'tool.down', at: at(0, 0), hit: canvas, keys: NO_KEYS })
    tool.send({ type: 'tool.cancel' })
    expect(tool.getSnapshot().matches('idle')).toBe(true)
  })
})

describe('Connection tool', () => {
  it('connects the pressed item to the item under the release', () => {
    const { connections, selection } = machines()
    const made: unknown[] = []
    connections.on('createConnection', (event) => made.push(event))
    const tool = createActor(connectionTool, { input: { connections, selection } }).start()
    tool.send({ type: 'tool.down', at: at(0, 0), hit: canvas, keys: NO_KEYS })
    expect(connections.getSnapshot().matches('idle')).toBe(true)
    tool.send({ type: 'tool.down', at: at(10, 10), hit: { kind: 'node', id: 'n1' }, keys: NO_KEYS })
    tool.send({ type: 'tool.move', at: at(420, 20), keys: NO_KEYS })
    expect(connections.getSnapshot().context.draft).toEqual({ from: 'n1', point: { x: 420, y: 20 } })
    tool.send({ type: 'tool.up', at: at(420, 20), hit: { kind: 'node', id: 'n2' }, keys: NO_KEYS })
    expect(made).toEqual([{ type: 'createConnection', from: 'n1', to: 'n2' }])
    tool.send({ type: 'tool.down', at: at(10, 10), hit: { kind: 'node', id: 'n1' }, keys: NO_KEYS })
    tool.send({ type: 'tool.cancel' })
    expect(connections.getSnapshot().context.draft).toBeNull()
  })
})

describe('Shape tool (#155)', () => {
  function drawing() {
    const viewport = createActor(viewportMachine, { input: { view: { x: 0, y: 0, scale: 1 } } }).start()
    viewport.send({ type: 'SELECT_SHAPE', shape: 'diamond' })
    const placed: unknown[] = []
    viewport.on('placeShape', (event) => placed.push(event))
    const tool = createActor(shapeTool, { input: { viewport } }).start()
    return { viewport, placed, tool }
  }

  it('places the type’s default size centred on a click, and returns to the Pointer', () => {
    const { viewport, placed, tool } = drawing()
    tool.send({ type: 'tool.down', at: at(400, 300), hit: canvas, keys: NO_KEYS })
    tool.send({ type: 'tool.move', at: at(401, 300), keys: NO_KEYS })
    tool.send({ type: 'tool.up', at: at(401, 300), hit: canvas, keys: NO_KEYS })
    expect(placed).toEqual([{ type: 'placeShape', shape: 'diamond', x: 321, y: 240, w: 160, h: 120 }])
    expect(viewport.getSnapshot().context).toMatchObject({ tool: 'pointer', shapeDraft: null })
  })

  it('shows a draft while dragging and places the drawn box, with Shift keeping the ratio', () => {
    const { viewport, placed, tool } = drawing()
    tool.send({ type: 'tool.down', at: at(100, 100), hit: canvas, keys: NO_KEYS })
    tool.send({ type: 'tool.move', at: at(260, 190), keys: NO_KEYS })
    expect(viewport.getSnapshot().context.shapeDraft).toEqual({ shape: 'diamond', x: 100, y: 100, w: 160, h: 90 })
    tool.send({ type: 'tool.up', at: at(260, 190), hit: canvas, keys: { shift: true, alt: false } })
    expect(placed).toEqual([{ type: 'placeShape', shape: 'diamond', x: 100, y: 100, w: 160, h: 120 }])
    expect(viewport.getSnapshot().context.shapeDraft).toBeNull()
  })

  it('draws from over an item too, and a cancelled drag places nothing and clears the draft', () => {
    const { viewport, placed, tool } = drawing()
    tool.send({ type: 'tool.down', at: at(10, 10), hit: { kind: 'node', id: 'n1' }, keys: NO_KEYS })
    tool.send({ type: 'tool.move', at: at(200, 200), keys: NO_KEYS })
    expect(viewport.getSnapshot().context.shapeDraft).not.toBeNull()
    tool.send({ type: 'tool.cancel' })
    expect(viewport.getSnapshot().context.shapeDraft).toBeNull()
    expect(placed).toEqual([])
    expect(viewport.getSnapshot().context.tool).toBe('shape')
    expect(routePress({ tool: 'shape', hit: { kind: 'node', id: 'n1' }, button: 0, spaceHeld: false })).toBe('shape')
    expect(routePress({ tool: 'shape', hit: { kind: 'edge', id: 'e1' }, button: 0, spaceHeld: false })).toBe('shape')
  })
})
