// Scaling the selection's box (#158): positions and sizes scale with it, a session keeps its size,
// and no item goes under its kind's minimum.
import { describe, expect, it } from 'vitest'
import { boundsOf, groupMinimum, resizeItems, scaleItems, type ScaledItem } from './groupResize'

const NOTE_MIN = { w: 100, h: 80 }
const DOC_MIN = { w: 160, h: 100 }
// Maya's launch note, the returns checklist to its right, and her agent session below them.
const note: ScaledItem = { id: 'note', x: 0, y: 0, w: 180, h: 150, minimum: NOTE_MIN }
const checklist: ScaledItem = { id: 'checklist', x: 220, y: 0, w: 180, h: 150, minimum: DOC_MIN }
const orb: ScaledItem = { id: 'orb', x: 160, y: 200, w: 80, h: 100, minimum: null }

describe('group resize', () => {
  it('bounds the items', () => {
    expect(boundsOf([note, checklist, orb])).toEqual({ x: 0, y: 0, w: 400, h: 300 })
  })

  it('scales positions and sizes with the box', () => {
    const scaled = scaleItems({ x: 0, y: 0, w: 400, h: 150 }, { x: 100, y: 50, w: 800, h: 300 }, [note, checklist])
    expect(scaled).toEqual([
      { id: 'note', x: 100, y: 50, w: 360, h: 300 },
      { id: 'checklist', x: 540, y: 50, w: 360, h: 300 },
    ])
  })

  it('keeps a session’s size and moves its centre with the box', () => {
    const [moved] = scaleItems({ x: 0, y: 0, w: 400, h: 300 }, { x: 0, y: 0, w: 800, h: 600 }, [orb])
    expect(moved).toEqual({ id: 'orb', x: 360, y: 450, w: 80, h: 100 })
  })

  it('stops the box where the tightest item reaches its minimum', () => {
    // The checklist's 160 × 100 minimum is 8/9 of its width: the box cannot shrink past 8/9 of 400.
    expect(groupMinimum({ x: 0, y: 0, w: 400, h: 150 }, [note, checklist])).toEqual({ w: (400 * 160) / 180, h: 100 })
    const shrunk = resizeItems([note, checklist], { handle: 'se', delta: { x: -390, y: -140 } }, { shift: false, alt: false })
    expect(shrunk[1].w).toBeCloseTo(160)
    expect(shrunk[1].h).toBe(100)
    expect(shrunk[0].w).toBeGreaterThanOrEqual(NOTE_MIN.w)
  })

  it('maps one item exactly onto the box the one-item rules give', () => {
    const doc: ScaledItem = { id: 'doc', x: 0, y: 0, w: 290, h: 230, minimum: DOC_MIN }
    expect(resizeItems([doc], { handle: 'se', delta: { x: 30, y: 20 } }, { shift: false, alt: false })).toEqual([{ id: 'doc', x: 0, y: 0, w: 320, h: 250 }])
    expect(resizeItems([doc], { handle: 'se', delta: { x: -500, y: -500 } }, { shift: false, alt: false })).toEqual([{ id: 'doc', x: 0, y: 0, w: 160, h: 100 }])
  })

  it('leaves items in place in a box with no width or height', () => {
    const line: ScaledItem = { id: 'orb', x: 0, y: 0, w: 0, h: 0, minimum: null }
    expect(scaleItems({ x: 0, y: 0, w: 0, h: 0 }, { x: 10, y: 10, w: 0, h: 0 }, [line])).toEqual([{ id: 'orb', x: 10, y: 10, w: 0, h: 0 }])
    expect(groupMinimum({ x: 0, y: 0, w: 0, h: 0 }, [{ ...line, minimum: NOTE_MIN }])).toEqual(NOTE_MIN)
  })
})
