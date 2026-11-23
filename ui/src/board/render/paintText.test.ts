// Board text on the canvas (#157): pieces, markers, marks, bars when too small, the item being edited
// skipped, and a resize that rewraps or scales.
import { describe, expect, it } from 'vitest'
import type { BoardText } from '../model'
import { drawTexts, scalesText, textFit } from './paintText'
import { readTheme } from './theme'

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

const launch: BoardText = {
  id: 't1', kind: 'text', contentId: '', mode: 'minimized', x: 0, y: 0, w: 300, h: 100, z: 'a0', size: 16, align: 'left', wrap: true,
  blocks: [
    { type: 'paragraph', runs: [{ text: 'Summer', marks: ['bold'] }, { text: ' sale ' }, { text: 'SALE20', marks: ['code', 'strike'] }, { text: ' rules', marks: [{ link: 'https://example.com' }, { color: 'red' }] }] },
    { type: 'check', checked: true, runs: [{ text: 'Banner' }] },
    { type: 'check', checked: false, runs: [{ text: 'Stock' }] },
    { type: 'ordered', runs: [{ text: 'Publish' }] },
  ],
}
const frame = (patch = {}) => ({ view: { x: 0, y: 0, scale: 1 }, theme: readTheme(document.body), inView: new Set(['t1']), preview: () => undefined, editing: null, ...patch })

describe('text on the canvas', () => {
  it('draws each piece, marker and mark', () => {
    const { ctx, calls } = recordingContext()
    drawTexts(ctx, [launch], frame())
    expect(count(calls, 'fillText')).toBe(8) // Summer, sale, SALE20, rules, Banner, Stock, Publish, and the "1." marker
    expect(count(calls, 'strokeRect')).toBe(2) // two check boxes
    expect(count(calls, 'fillRect')).toBeGreaterThanOrEqual(4) // code tint, strike, underline, the ticked box
  })
  it('draws bars when the text is too small to read, and skips what it should', () => {
    const small = recordingContext()
    drawTexts(small.ctx, [launch], frame({ view: { x: 0, y: 0, scale: 0.1 } }))
    expect(small.calls).not.toContain('fillText')
    expect(small.calls).toContain('fillRect')
    const skipped = recordingContext()
    drawTexts(skipped.ctx, [launch], frame({ editing: 't1' }))
    drawTexts(skipped.ctx, [launch], frame({ inView: new Set() }))
    expect(skipped.calls).toEqual([])
  })
  it('rewraps a resize that changes the ratio and scales one that keeps it', () => {
    expect(scalesText(launch, { x: 0, y: 0, w: 600, h: 200 })).toBe(true)
    expect(textFit(launch, { x: 0, y: 0, w: 600, h: 200 })).toEqual({ scale: 2, width: 300 })
    expect(textFit(launch, { x: 0, y: 0, w: 150, h: 100 })).toEqual({ scale: 1, width: 150 })
    expect(textFit({ ...launch, wrap: false }, launch)).toEqual({ scale: 1, width: null })
    const { ctx, calls } = recordingContext()
    drawTexts(ctx, [launch], frame({ inView: new Set(), preview: () => ({ x: 0, y: 0, w: 600, h: 200 }) }))
    expect(calls).toContain('scale')
  })
})
