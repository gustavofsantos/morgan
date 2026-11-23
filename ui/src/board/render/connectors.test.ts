// Connector hits, chrome and painting (#156), on the Summer sale launch board's checkout flow:
// "Checkout" and the "Paid?" decision joined by an elbow connector labelled "pay".
import { describe, expect, it } from 'vitest'
import { createBoardView } from '../boardView'
import { connectorChrome } from '../connectors/chrome'
import { frameLayouts, itemBoxes, layoutAll, withDrag } from '../connectors/layout'
import type { OpenBoard } from '../openBoard'
import { createSceneStore } from '../scene/store'
import { anchorAt, bendGrip, boardLayouts, dotPoint, gripAt, hoveredItem, lineAt } from './connectorHit'
import { hitAt } from './hit'
import { drawConnectors, traceHead } from './paintConnectors'
import { drawConnectorChrome, NO_CONNECTOR_CHROME } from './paintConnectorChrome'
import { readTheme } from './theme'

function openBoard(): OpenBoard {
  const scene = createSceneStore({ write: () => new Promise(() => undefined) })
  scene.load({
    b1: { type: 'board', title: 'Summer sale launch' },
    s1: { type: 'shape', shape: 'rectangle', x: 0, y: 0, w: 200, h: 100, z: 'a0', text: 'Checkout' },
    s2: { type: 'shape', shape: 'diamond', x: 400, y: 0, w: 160, h: 120, z: 'a1', text: 'Paid?' },
    e1: { type: 'connector', from: { id: 's1', anchor: 'right' }, to: { id: 's2', anchor: 'left' }, routing: 'elbow', label: 'pay', arrows: { to: 'triangle', from: 'dot' } },
    e2: { type: 'connector', from: { id: 's2', anchor: 'bottom' }, to: { x: 480, y: 400 }, routing: 'curved', arrows: { to: 'arrow', from: 'diamond' }, style: { stroke: 'red', dash: 'dotted', stroke_width: 4 } },
  }, 0)
  return { id: 'b1', scene, view: createBoardView(scene, 'b1') } as unknown as OpenBoard
}

function recordingContext() {
  const calls: string[] = []
  const target: Record<string, unknown> = { canvas: { width: 100, height: 100 } }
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

describe('connector hits', () => {
  const board = openBoard()
  const elbow = boardLayouts(board).find((layout) => layout.connection.id === 'e1')!
  it('finds a line, the grips of a selected connector and the elbow’s middle', () => {
    expect(lineAt(boardLayouts(board), { x: 300, y: 52 }, 1)?.connection.id).toBe('e1')
    expect(lineAt(boardLayouts(board), { x: 300, y: 300 }, 1)).toBeUndefined()
    expect(gripAt(elbow, { x: 203, y: 50 }, 1)).toBe('from')
    expect(gripAt(elbow, { x: 398, y: 60 }, 1)).toBe('to')
    // The label "pay" sits on the elbow's middle, so the grip moves a quarter along the segment.
    const bend = bendGrip(elbow)!
    expect(bend.x).toBe(300)
    expect(bend.y).toBeCloseTo(52.5)
    expect(gripAt(elbow, bend, 1)).toBe('bend')
    expect(gripAt(elbow, { x: 0, y: 300 }, 1)).toBeUndefined()
    const curve = boardLayouts(board).find((layout) => layout.connection.id === 'e2')!
    expect(bendGrip(curve)).toBeNull()
  })
  it('shows anchor dots just outside the item the pointer is near, and hits them', () => {
    expect(dotPoint({ x: 0, y: 0, w: 200, h: 100 }, 'top', 2)).toEqual({ x: 100, y: -7 })
    expect(hoveredItem(board, { x: 100, y: -10 }, 1)?.id).toBe('s1')
    expect(hoveredItem(board, { x: 900, y: 900 }, 1)).toBeUndefined()
    expect(anchorAt(board, { x: 100, y: -14 }, 1)).toEqual({ id: 's1', side: 'top' })
    expect(anchorAt(board, { x: 100, y: 50 }, 1)).toBeUndefined()
    expect(anchorAt(board, { x: 900, y: 900 }, 1)).toBeUndefined()
  })
  it('answers a press with a grip of the selected connector, its label chip, or an anchor dot', () => {
    const body = document.body
    expect(hitAt({ board, target: body, point: { x: 203, y: 50 }, scale: 1, connector: 'e1' })).toEqual({ kind: 'connector', id: 'e1', part: 'from' })
    expect(hitAt({ board, target: body, point: { x: 203, y: 50 }, scale: 1, connector: 'gone' })).toEqual({ kind: 'edge', id: 'e1' })
    const chip = document.createElement('div')
    chip.dataset.edgeChip = 'e1'
    expect(hitAt({ board, target: chip, point: { x: 0, y: 0 }, scale: 1, connector: 'e1' })).toEqual({ kind: 'connector', id: 'e1', part: 'label' })
    expect(hitAt({ board, target: body, point: { x: 100, y: -14 }, scale: 1, anchors: true })).toEqual({ kind: 'anchor', id: 's1', side: 'top' })
    expect(hitAt({ board, target: body, point: { x: 100, y: -14 }, scale: 1, anchors: true, accept: (id) => id !== 's1' })).toEqual({ kind: 'canvas' })
  })
})

const elbowOf = () => boardLayouts(openBoard()).find((layout) => layout.connection.id === 'e1')!

describe('connector chrome', () => {
  const board = openBoard()
  const view = board.view.getSnapshot()
  const boxOf = itemBoxes(view)
  const base = { tool: 'pointer' as const, drag: null, selectedId: null, layouts: frameLayouts(view, { preview: () => undefined, drag: null }), hoverItem: null, boxOf, busy: false }
  it('shows a hovered item’s dots with the Pointer or Connection tool, not while another gesture runs', () => {
    const hoverItem = { id: 's1', box: { x: 0, y: 0, w: 200, h: 100 } }
    expect(connectorChrome({ ...base, hoverItem }).dots).toEqual({ box: hoverItem.box, lit: null })
    expect(connectorChrome({ ...base, hoverItem, tool: 'connection' }).dots).not.toBeNull()
    expect(connectorChrome({ ...base, hoverItem, tool: 'hand' }).dots).toBeNull()
    expect(connectorChrome({ ...base, hoverItem, busy: true }).dots).toBeNull()
  })
  it('shows the selected connector’s grips, and the drop target with the side it would take', () => {
    expect(connectorChrome({ ...base, selectedId: 'e1' }).grips).toMatchObject({ ends: [{ x: 200, y: 50 }, { x: 400, y: 60 }], bend: { x: 300 } })
    expect(bendGrip({ ...elbowOf(), connection: { ...elbowOf().connection, label: '' } })).toEqual({ x: 300, y: 55 })
    expect(connectorChrome({ ...base, selectedId: 'e1', tool: 'connection' }).grips).toBeNull()
    const drag = { kind: 'end' as const, id: 'e1', which: 'to' as const, end: { id: 's1', anchor: 'bottom' as const }, target: 's1', moved: true }
    expect(connectorChrome({ ...base, selectedId: 'e1', drag }).dots).toMatchObject({ box: { x: 0, y: 0, w: 200, h: 100 }, lit: 'bottom' })
    const draft = { kind: 'new' as const, from: { id: 's2' }, to: { x: 1, y: 1 }, target: null, moved: true }
    expect(connectorChrome({ ...base, drag: draft })).toEqual({ grips: null, dots: null })
    const label = { kind: 'label' as const, id: 'e1', labelAt: 0.2, moved: true }
    expect(connectorChrome({ ...base, selectedId: 'e1', drag: label }).dots).toBeNull()
  })
  it('paints dots, the lit dot and grips', () => {
    const { ctx, calls } = recordingContext()
    drawConnectorChrome(ctx, { grips: { ends: [{ x: 0, y: 0 }, { x: 9, y: 9 }], bend: { x: 5, y: 5 } }, dots: { box: { x: 0, y: 0, w: 10, h: 10 }, lit: 'left' } }, { scale: 1, theme })
    expect(count(calls, 'arc')).toBe(7)
    const none = recordingContext()
    drawConnectorChrome(none.ctx, NO_CONNECTOR_CHROME, { scale: 1, theme })
    expect(none.calls).toEqual([])
  })
})

describe('connector painting', () => {
  const board = openBoard()
  const view = board.view.getSnapshot()
  it('strokes each ink once and draws every arrowhead kind', () => {
    const { ctx, calls } = recordingContext()
    const layouts = layoutAll(view.edges, itemBoxes(view))
    drawConnectors(ctx, layouts, { scale: 1, theme, inView: new Set(['s1']), selected: new Set(), selectedEdge: null, dragging: null })
    expect(count(calls, 'bezierCurveTo')).toBe(1)
    expect(count(calls, 'arc')).toBe(1) // the dot at e1's start
    expect(count(calls, 'closePath')).toBe(2) // the triangle and the diamond
    expect(count(calls, 'fill')).toBe(3)
  })
  it('skips connectors out of view and lights the dragged one', () => {
    const edges = withDrag(view.edges, { kind: 'label', id: 'e1', labelAt: 0.1, moved: true })
    const layouts = layoutAll(edges.filter((edge) => edge.id === 'e1'), itemBoxes(view))
    const { ctx, calls } = recordingContext()
    drawConnectors(ctx, layouts, { scale: 1, theme, inView: new Set(), selected: new Set(), selectedEdge: null, dragging: null })
    expect(calls).not.toContain('lineTo')
    const lit = recordingContext()
    drawConnectors(lit.ctx, layouts, { scale: 1, theme, inView: new Set(), selected: new Set(), selectedEdge: null, dragging: 'e1' })
    expect(lit.calls).toContain('lineTo')
    expect(layouts[0].connection.labelAt).toBe(0.1)
  })
  it('draws nothing for no arrowhead', () => {
    const { ctx, calls } = recordingContext()
    expect(traceHead(ctx, 'none', { tip: { x: 0, y: 0 }, angle: 0, width: 1 })).toBeNull()
    expect(calls).toEqual([])
  })
})
