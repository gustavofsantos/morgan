// Shapes on the lower canvas (#155), through a context that records what is drawn.
import { describe, expect, it } from 'vitest'
import type { BoardShape } from '../model'
import { resolveStyle } from '../shapePalette'
import { drawShapes, type ShapeFrame } from './paintShapes'
import { readTheme } from './theme'

type Call = [string, ...unknown[]]

function recordingContext() {
  const calls: Call[] = []
  const state: Record<string, unknown> = { measureText: (text: string) => ({ width: text.length * 8 }) }
  const ctx = new Proxy(state, {
    get: (object, key: string) => (key in object ? object[key] : (...args: unknown[]) => void calls.push([key, ...args])),
    set: (object, key: string, value) => {
      calls.push([`set ${key}`, value])
      object[key] = value
      return true
    },
  })
  return { ctx: ctx as unknown as CanvasRenderingContext2D, calls }
}

const theme = readTheme(document.body)
// A decision diamond and the orders database from the payment flow.
const shape = (id: string, patch: Partial<Omit<BoardShape, 'style'>> & { style?: unknown } = {}): BoardShape => {
  const kind = patch.shape ?? 'rectangle'
  const { style, ...rest } = patch
  return { id, kind: 'shape', contentId: '', mode: 'minimized', x: 0, y: 0, w: 160, h: 100, z: 'a0', shape: kind, text: '', ...rest, style: resolveStyle(style, kind) }
}
const frame = (patch: Partial<ShapeFrame> = {}): ShapeFrame => ({ view: { x: 0, y: 0, scale: 1 }, theme, inView: new Set(['a', 'b']), preview: () => undefined, editing: null, ...patch })
const names = (calls: Call[]) => calls.map((call) => call[0])
const values = (calls: Call[], name: string) => calls.filter((call) => call[0] === name).map((call) => call[1])

describe('shapes on the canvas', () => {
  it('fills and strokes a shape with its palette colours, width and dash', () => {
    const { ctx, calls } = recordingContext()
    drawShapes(ctx, [shape('a', { style: { fill: 'blue', stroke: 'red', stroke_width: 4, dash: 'dashed', opacity: 0.5 } })], frame())
    expect(values(calls, 'set fillStyle')).toEqual([theme.palette.blue.fill])
    expect(values(calls, 'set strokeStyle')).toEqual([theme.palette.red.stroke])
    expect(values(calls, 'set lineWidth')).toEqual([4])
    expect(values(calls, 'setLineDash')).toEqual([[16, 12], []])
    expect(values(calls, 'set globalAlpha')).toEqual([0.5, 1])
    expect(names(calls)).toContain('fill')
    expect(names(calls)).toContain('stroke')
  })

  it('leaves a shape with no fill unfilled, and draws only what is in view', () => {
    const { ctx, calls } = recordingContext()
    drawShapes(ctx, [shape('a', { style: { fill: 'none' } }), shape('far')], frame())
    expect(names(calls)).not.toContain('fill')
    expect(names(calls).filter((name) => name === 'stroke')).toHaveLength(1)
  })

  it('draws a shape a gesture moves out of view, at its previewed place', () => {
    const { ctx, calls } = recordingContext()
    drawShapes(ctx, [shape('far')], frame({ preview: () => ({ x: 500, y: 40, w: 160, h: 100 }) }))
    expect(calls.filter((call) => call[0] === 'roundRect')).toEqual([['roundRect', 500, 40, 160, 100, 0]])
  })

  it('strokes a database’s rim after its outline', () => {
    const { ctx, calls } = recordingContext()
    drawShapes(ctx, [shape('a', { shape: 'cylinder' })], frame())
    expect(names(calls).filter((name) => name === 'stroke')).toHaveLength(2)
    expect(names(calls).filter((name) => name === 'ellipse')).toHaveLength(3)
  })

  it('writes the text centred, wrapped to the shape, and skips it when zoomed far out', () => {
    const near = recordingContext()
    drawShapes(near.ctx, [shape('a', { text: 'Check stock for the 12 sale SKUs before Friday' })], frame())
    const lines = values(near.calls, 'fillText')
    expect(lines.length).toBeGreaterThan(1)
    expect(lines.join(' ')).toBe('Check stock for the 12 sale SKUs before Friday')
    expect(values(near.calls, 'set textAlign')).toEqual(['center'])
    const far = recordingContext()
    drawShapes(far.ctx, [shape('a', { text: 'Paid?' })], frame({ view: { x: 0, y: 0, scale: 0.2 } }))
    expect(names(far.calls)).not.toContain('fillText')
  })

  it('leaves the text to the editor while the shape is being edited', () => {
    const { ctx, calls } = recordingContext()
    drawShapes(ctx, [shape('a', { text: 'Paid?' })], frame({ editing: 'a' }))
    expect(names(calls)).not.toContain('fillText')
    expect(names(calls)).toContain('stroke')
  })

  it('clips text that is taller than the shape', () => {
    const { ctx, calls } = recordingContext()
    drawShapes(ctx, [shape('a', { h: 40, text: Array.from({ length: 6 }, (_, i) => `line ${i}`).join('\n') })], frame())
    expect(names(calls)).toEqual(expect.arrayContaining(['save', 'clip', 'restore']))
  })
})
