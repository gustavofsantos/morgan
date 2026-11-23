// The renderer's pure rules (#151): what the DOM mounts, what the canvases paint, and what a pointer hits
// when nothing is mounted. Runs without a real canvas: a recording context stands in.
import { describe, expect, it } from 'vitest'
import { createBoardView } from '../boardView'
import type { OpenBoard } from '../openBoard'
import { createSceneStore } from '../scene/store'
import type { RecordSnapshot } from '../scene/types'
import { edgeAtPoint, edgeIdAt, hitAt, nodeAtPoint, nodeIdAt } from './hit'
import { isOverview } from './lod'
import { DRAFT_ID, frameLayouts } from '../connectors/layout'
import { paintChrome, type ChromeFrame } from './paintChrome'
import { NO_CONNECTOR_CHROME } from './paintConnectorChrome'
import { paintScene, type SceneFrame } from './paintScene'
import { readTheme } from './theme'
import { sameVisible, visibleIds } from './visibleNodes'

// The Summer sale launch board: a checklist, a note, Maya's agent session, a note on top, one connection.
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

/** A 2D context that records the calls the painters make. */
function recordingContext() {
  const calls: string[] = []
  const target: Record<string, unknown> = { canvas: { width: 1280, height: 800 } }
  const ctx = new Proxy(target, {
    get: (object, key: string) => (key in object ? object[key] : (..._args: unknown[]) => void calls.push(key)),
    set: (object, key: string, value) => {
      object[key] = value
      return true
    },
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

const count = (calls: string[], name: string) => calls.filter((call) => call === name).length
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

describe('lower canvas', () => {
  const board = openBoard()
  const frame = (patch: Partial<SceneFrame> = {}): SceneFrame => ({
    view: { x: 0, y: 0, scale: 0.2 },
    dpr: 1,
    ...board.view.getSnapshot(),
    inView: new Set(['n1', 'n2', 'n3', 'n4']),
    previews: new Set(['n1', 'n2', 'n3', 'n4']),
    selected: new Set(),
    editing: null,
    selectedEdge: null,
    preview: () => undefined,
    connectors: frameLayouts(board.view.getSnapshot(), { preview: () => undefined, drag: null }),
    dragging: null,
    theme,
    ...patch,
  })
  it('draws every preview and every connection', () => {
    const { ctx, calls } = recordingContext()
    paintScene(ctx, frame())
    expect(count(calls, 'roundRect')).toBe(3)
    expect(count(calls, 'arc')).toBe(1)
    expect(count(calls, 'lineTo')).toBe(1)
    expect(calls).toContain('rect') // the document's skeleton bars
  })
  it('draws an item of a kind from a newer build as one neutral card, without bars (#153)', () => {
    const { ctx, calls } = recordingContext()
    const teaser = { id: 't1', kind: 'video', contentId: 'v-teaser', x: 0, y: 400, w: 240, h: 160, mode: 'minimized' as const, z: 'z0' }
    paintScene(ctx, frame({ nodes: [teaser], inView: new Set(['t1']), previews: new Set(['t1']), connectors: [] }))
    expect(count(calls, 'roundRect')).toBe(1)
    expect(calls).not.toContain('rect')
  })
  it('draws connections but no previews for mounted components, and lights the selected connection', () => {
    const { ctx, calls } = recordingContext()
    paintScene(ctx, frame({ view: { x: 0, y: 0, scale: 1 }, previews: new Set(), selectedEdge: 'e1' }))
    expect(count(calls, 'roundRect')).toBe(0)
    expect(count(calls, 'lineTo')).toBe(1)
    expect(count(calls, 'stroke')).toBe(1) // one path per ink: here only the accent one
  })
  it('applies a drag, a resize and the draft connector with its arrow, and rings selected previews', () => {
    const { ctx, calls } = recordingContext()
    const preview = (id: string) => ({ n1: { x: 10, y: 0, w: 290, h: 230 }, n2: { x: 400, y: 0, w: 300, h: 300 } } as Record<string, { x: number; y: number; w: number; h: number }>)[id]
    const drag = { kind: 'new' as const, from: { id: 'n1' }, to: { x: 900, y: 900 }, target: null, moved: true }
    paintScene(ctx, frame({
      view: { x: 0, y: 0, scale: 0.1 },
      inView: new Set(['n1']),
      previews: new Set(['n1', 'n2']),
      selected: new Set(['n1']),
      preview,
      connectors: frameLayouts(board.view.getSnapshot(), { preview, drag }),
      dragging: DRAFT_ID,
    }))
    expect(count(calls, 'roundRect')).toBe(3) // the two previews, then the checklist's selection ring
    expect(count(calls, 'lineTo')).toBe(4) // the connection, the draft, and the draft's open arrowhead (two strokes)
    expect(calls).not.toContain('rect') // too small for bars
  })
  it('skips a draft whose source is gone', () => {
    const drag = { kind: 'new' as const, from: { id: 'missing' }, to: { x: 1, y: 1 }, target: null, moved: true }
    expect(frameLayouts(board.view.getSnapshot(), { preview: () => undefined, drag }).map((layout) => layout.connection.id)).toEqual(['e1'])
  })
})

describe('upper canvas', () => {
  const frame = (patch: Partial<ChromeFrame> = {}): ChromeFrame => ({
    view: { x: 0, y: 0, scale: 1 }, dpr: 2, theme, marquee: null, ghost: null, hoverEdge: null, selection: null, outline: null, connector: NO_CONNECTOR_CHROME, ...patch,
  })
  it('draws the Shape tool’s outline dashed, in the shape’s own outline', () => {
    const { ctx, calls } = recordingContext()
    paintChrome(ctx, frame({ outline: { shape: 'ellipse', box: { x: 0, y: 0, w: 160, h: 100 } } }))
    expect(calls).toEqual(expect.arrayContaining(['ellipse', 'fill', 'setLineDash', 'stroke']))
  })
  it('draws nothing at rest', () => {
    const { ctx, calls } = recordingContext()
    paintChrome(ctx, frame())
    expect(calls).toEqual(['setTransform', 'clearRect', 'setTransform'])
  })
  it('draws the marquee, the hovered connection and the placement preview', () => {
    const { ctx, calls } = recordingContext()
    paintChrome(ctx, frame({
      marquee: { x: 0, y: 0, w: 100, h: 50 },
      hoverEdge: [{ x: 0, y: 0 }, { x: 10, y: 10 }],
      ghost: { kind: 'postit', at: { x: 200, y: 150 } },
    }))
    expect(calls).toEqual(expect.arrayContaining(['fillRect', 'strokeRect', 'lineTo', 'roundRect', 'setLineDash']))
    const doc = recordingContext()
    paintChrome(doc.ctx, frame({ ghost: { kind: 'doc', at: { x: 0, y: 0 } } }))
    expect(doc.calls).toContain('roundRect')
  })
  it('frames the selection, with four corner handles for one item', () => {
    const one = recordingContext()
    paintChrome(one.ctx, frame({ selection: { box: { x: 0, y: 0, w: 290, h: 230 }, handles: { id: 'n1' } } }))
    expect(count(one.calls, 'strokeRect')).toBe(5)
    expect(count(one.calls, 'fillRect')).toBe(4)
    const many = recordingContext()
    paintChrome(many.ctx, frame({ selection: { box: { x: 0, y: 0, w: 580, h: 230 }, handles: null } }))
    expect(count(many.calls, 'strokeRect')).toBe(1)
  })
})

describe('hit-testing shapes (#155)', () => {
  // A decision diamond at the far end of the board, with a rectangle behind its top-left corner.
  const board = openBoard()
  board.scene.applyLocal([
    { recordId: 'box', recordType: 'shape', set: { x: 1000, y: 1000, w: 200, h: 100, z: 'a4', shape: 'rectangle' } },
    { recordId: 'paid', recordType: 'shape', set: { x: 1000, y: 1000, w: 200, h: 100, z: 'a5', shape: 'diamond', text: 'Paid?' } },
  ])
  it('hits a shape on its outline, and lets a press through the corner of a diamond to what is under it', () => {
    expect(nodeAtPoint(board, { x: 1100, y: 1050 })?.id).toBe('paid')
    expect(nodeAtPoint(board, { x: 1004, y: 1004 })?.id).toBe('box')
    expect(nodeAtPoint(board, { x: 1300, y: 1050 })).toBeUndefined()
  })
  it('answers a press with the shape as a node hit', () => {
    expect(hitAt({ board, target: document.body, point: { x: 1100, y: 1050 }, scale: 1 })).toEqual({ kind: 'node', id: 'paid' })
  })
})

describe('hit-testing without DOM components', () => {
  const board = openBoard()
  it('finds the topmost node at a world point', () => {
    expect(nodeAtPoint(board, { x: 150, y: 120 })?.id).toBe('n4')
    expect(nodeAtPoint(board, { x: 10, y: 10 })?.id).toBe('n1')
    expect(nodeAtPoint(board, { x: 3000, y: 3000 })).toBeUndefined()
  })
  it('prefers a mounted component, and never hits through a label chip', () => {
    const element = document.createElement('article')
    element.dataset.nodeId = 'n2'
    const child = element.appendChild(document.createElement('span'))
    expect(nodeIdAt(child, { x: 10, y: 10 }, board)).toBe('n2')
    const chip = document.createElement('div')
    chip.dataset.edgeChip = 'e1'
    expect(nodeIdAt(chip, { x: 10, y: 10 }, board)).toBeUndefined()
    expect(nodeIdAt(document.body, { x: 10, y: 10 }, board)).toBe('n1')
  })
  it('finds a connection line within a few screen pixels, or its label chip', () => {
    const line = edgeAtPoint(board, { x: 0, y: 0 }, 100)
    expect(line).toBeUndefined()
    const [start, end] = edgeAtPoint(board, { x: 345, y: 95 }, 0.01)!.line
    const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
    expect(edgeAtPoint(board, middle, 1)?.id).toBe('e1')
    expect(edgeAtPoint(board, { x: middle.x, y: middle.y + 40 }, 1)).toBeUndefined()
    expect(edgeAtPoint(board, { x: middle.x, y: middle.y + 40 }, 0.1)?.id).toBe('e1') // 40 world px is 4 screen px
    const chip = document.createElement('div')
    chip.dataset.edgeChip = 'e1'
    expect(edgeIdAt(chip, middle, { board, scale: 1 })).toBe('e1')
    const node = document.createElement('article')
    node.dataset.nodeId = 'n1'
    expect(edgeIdAt(node, middle, { board, scale: 1 })).toBeUndefined()
    expect(edgeIdAt(document.body, middle, { board, scale: 1 })).toBe('e1')
  })
  it('hits a handle first, then the topmost node, then a connection, then the canvas', () => {
    const body = document.body
    const handles = { id: 'n1', box: { x: 0, y: 0, w: 290, h: 230 } }
    expect(hitAt({ board, target: body, point: { x: 289, y: 229 }, scale: 1, handles })).toEqual({ kind: 'handle', id: 'n1', handle: 'se' })
    expect(hitAt({ board, target: body, point: { x: 150, y: 120 }, scale: 1, handles })).toEqual({ kind: 'node', id: 'n4' })
    const [start, end] = edgeAtPoint(board, { x: 345, y: 95 }, 0.01)!.line
    const middle = { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2 }
    expect(hitAt({ board, target: body, point: middle, scale: 1 })).toEqual({ kind: 'edge', id: 'e1' })
    expect(hitAt({ board, target: body, point: { x: 3000, y: 3000 }, scale: 1 })).toEqual({ kind: 'canvas' })
  })
  it('answers from the DOM for a mounted component or a label chip', () => {
    const element = document.createElement('article')
    element.dataset.nodeId = 'n2'
    expect(hitAt({ board, target: element, point: { x: 3000, y: 3000 }, scale: 1 })).toEqual({ kind: 'node', id: 'n2' })
    const chip = document.createElement('div')
    chip.dataset.edgeChip = 'e1'
    expect(hitAt({ board, target: chip, point: { x: 3000, y: 3000 }, scale: 1 })).toEqual({ kind: 'edge', id: 'e1' })
  })
  it('skips what the filter refuses: the note on top lets the press through to the checklist', () => {
    const accept = (id: string) => id !== 'n4' && id !== 'n1'
    const handles = { id: 'n1', box: { x: 0, y: 0, w: 290, h: 230 } }
    expect(hitAt({ board, target: document.body, point: { x: 150, y: 120 }, scale: 1, accept: (id) => id !== 'n4' })).toEqual({ kind: 'node', id: 'n1' })
    expect(hitAt({ board, target: document.body, point: { x: 289, y: 229 }, scale: 1, handles, accept })).toEqual({ kind: 'canvas' })
  })
})
