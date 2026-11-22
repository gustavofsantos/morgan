// The renderer's rules (#151): what the DOM mounts, what the canvas paints zoomed out, and which node a
// pointer hits when nothing is mounted. Runs without a real canvas: a recording context stands in.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createActor } from 'xstate'
import { createBoardView } from '../boardView'
import type { OpenBoard } from '../openBoard'
import { createSceneStore } from '../scene/store'
import type { RecordSnapshot } from '../scene/types'
import { selectionMachine } from '../selection'
import { viewportMachine } from '../viewport'
import { createBoardRenderer } from './boardRenderer'
import { nodeAtPoint, nodeIdAt } from './hit'
import { isOverview } from './lod'
import { paintOverview, type OverviewFrame } from './paintOverview'
import { readTheme } from './theme'
import { sameVisible, visibleIds } from './visibleNodes'

// The Summer sale launch board: a checklist, a note, Maya's agent session and one connection.
const RECORDS: RecordSnapshot = {
  b1: { type: 'board', title: 'Summer sale launch' },
  n1: { type: 'node', kind: 'doc', content_id: 'c-checklist', x: 0, y: 0, w: 290, h: 230, mode: 'minimized', z: 'a0' },
  n2: { type: 'node', kind: 'postit', content_id: 'c-note', x: 400, y: 0, w: 180, h: 150, mode: 'minimized', z: 'a1' },
  n3: { type: 'node', kind: 'session', content_id: 's1', x: 5000, y: 5000, w: 148, h: 136, mode: 'minimized', z: 'a2' },
  n4: { type: 'node', kind: 'postit', content_id: 'c-over', x: 100, y: 100, w: 180, h: 150, mode: 'minimized', z: 'a3' },
  e1: { type: 'connector', from: { id: 'n1' }, to: { id: 'n2' }, label: '' },
}

function openBoard(): OpenBoard {
  const scene = createSceneStore({ write: () => new Promise(() => undefined) })
  scene.load(RECORDS, 0)
  return { id: 'b1', scene, view: createBoardView(scene, 'b1') } as unknown as OpenBoard
}

/** A 2D context that records the calls the painter makes. */
function recordingContext() {
  const calls: string[] = []
  const target: Record<string, unknown> = { canvas: { width: 1280, height: 800 } }
  const ctx = new Proxy(target, {
    get: (target, key: string) => (key in target ? target[key] : (..._args: unknown[]) => void calls.push(key)),
    set: (target, key: string, value) => {
      target[key] = value
      return true
    },
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

const theme = readTheme(document.body)
const size = { width: 1280, height: 800 }

describe('visible components', () => {
  const board = openBoard()
  it('mounts everything while the board has no size', () => {
    expect(visibleIds({ view: { x: 0, y: 0, scale: 1 }, size: { width: 0, height: 0 }, query: board.scene.query, pinned: [] }).all).toBe(true)
  })
  it('mounts the components near the viewport, not the far ones', () => {
    const visible = visibleIds({ view: { x: 0, y: 0, scale: 1 }, size, query: board.scene.query, pinned: [] })
    expect(visible.overview).toBe(false)
    expect([...visible.ids]).toEqual(expect.arrayContaining(['n1', 'n2', 'n4']))
    expect(visible.ids.has('n3')).toBe(false)
  })
  it('mounts only pinned components zoomed out', () => {
    const visible = visibleIds({ view: { x: 0, y: 0, scale: 0.1 }, size, query: board.scene.query, pinned: ['n2'] })
    expect(visible).toMatchObject({ overview: true, all: false })
    expect([...visible.ids]).toEqual(['n2'])
  })
  it('compares sets by content', () => {
    const a = visibleIds({ view: { x: 0, y: 0, scale: 0.1 }, size, query: board.scene.query, pinned: ['n2'] })
    const b = visibleIds({ view: { x: 1, y: 0, scale: 0.2 }, size, query: board.scene.query, pinned: ['n2'] })
    const c = visibleIds({ view: { x: 1, y: 0, scale: 0.2 }, size, query: board.scene.query, pinned: ['n1'] })
    expect(sameVisible(a, b)).toBe(true)
    expect(sameVisible(a, c)).toBe(false)
    expect(isOverview(0.49)).toBe(true)
    expect(isOverview(0.5)).toBe(false)
  })
})

describe('overview painting', () => {
  const board = openBoard()
  const frame = (patch: Partial<OverviewFrame> = {}): OverviewFrame => ({
    view: { x: 0, y: 0, scale: 0.2 },
    dpr: 1,
    ...board.view.getSnapshot(),
    inView: new Set(['n1', 'n2', 'n3', 'n4']),
    selected: new Set(),
    drag: null,
    theme,
    ...patch,
  })
  it('draws every component in view and its connections', () => {
    const { ctx, calls } = recordingContext()
    paintOverview(ctx, frame())
    expect(calls.filter((call) => call === 'roundRect')).toHaveLength(3)
    expect(calls.filter((call) => call === 'arc')).toHaveLength(1)
    expect(calls.filter((call) => call === 'lineTo')).toHaveLength(1)
    expect(calls).toContain('rect') // the document's skeleton bars
  })
  it('skips components out of view, bars when tiny, and rings the selection', () => {
    const { ctx, calls } = recordingContext()
    paintOverview(ctx, frame({ view: { x: 0, y: 0, scale: 0.1 }, inView: new Set(['n1']), selected: new Set(['n1']), drag: { x: 10, y: 0 } }))
    expect(calls.filter((call) => call === 'roundRect')).toHaveLength(2) // the checklist, then its selection ring
    expect(calls).not.toContain('rect')
  })
})

describe('hit-testing without DOM components', () => {
  const board = openBoard()
  it('finds the topmost node at a world point', () => {
    expect(nodeAtPoint(board, { x: 150, y: 120 })?.id).toBe('n4')
    expect(nodeAtPoint(board, { x: 10, y: 10 })?.id).toBe('n1')
    expect(nodeAtPoint(board, { x: 3000, y: 3000 })).toBeUndefined()
  })
  it('prefers a mounted component, and never hits through a connection', () => {
    const element = document.createElement('article')
    element.dataset.nodeId = 'n2'
    const child = element.appendChild(document.createElement('span'))
    expect(nodeIdAt(child, { x: 10, y: 10 }, board)).toBe('n2')
    const edge = document.createElement('g')
    edge.dataset.edgeId = 'e1'
    expect(nodeIdAt(edge, { x: 10, y: 10 }, board)).toBeUndefined()
    expect(nodeIdAt(document.body, { x: 10, y: 10 }, board)).toBe('n1')
  })
})

describe('the board renderer', () => {
  afterEach(() => vi.restoreAllMocks())
  it('paints zoomed out, clears zoomed in, and unmounts cleanly', () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      callback(1000)
      return 0 // already ran, so the next change schedules a new frame
    })
    const { ctx, calls } = recordingContext()
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx)
    const host = document.createElement('main')
    Object.defineProperty(host, 'clientWidth', { value: 1280 })
    Object.defineProperty(host, 'clientHeight', { value: 800 })
    document.body.append(host)
    const actor = createActor(viewportMachine, { input: { view: { x: 0, y: 0, scale: 0.2 } } }).start()
    const selection = createActor(selectionMachine).start()
    const renderer = createBoardRenderer({ actor, selection, board: openBoard() })
    const stop = renderer.mount(host)
    expect(host.hasAttribute('data-overview')).toBe(true)
    expect(host.querySelector('canvas.board__canvas')).not.toBeNull()
    expect(calls).toContain('roundRect')
    expect(renderer.visible.getSnapshot().overview).toBe(true)

    calls.length = 0
    actor.send({ type: 'SET_VIEW', view: { x: 0, y: 0, scale: 1 } })
    expect(host.hasAttribute('data-overview')).toBe(false)
    expect(calls).toEqual(['setTransform', 'clearRect'])
    expect(renderer.visible.getSnapshot().ids.has('n1')).toBe(true)

    stop()
    expect(host.querySelector('canvas')).toBeNull()
    host.remove()
  })
})
