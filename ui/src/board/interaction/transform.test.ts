// Transform handles (#152): which handle a press grabs, and the box a handle drag gives.
import { describe, expect, it } from 'vitest'
import { handleAt, handlePoint, resizeBox } from './transform'

// Maya's launch checklist, a minimized document at (100, 100).
const box = { x: 100, y: 100, w: 290, h: 230 }
const minimum = { w: 160, h: 100 }
const plain = { shift: false, alt: false, minimum }

describe('handleAt', () => {
  it('grabs a corner within a few screen pixels of it', () => {
    expect(handleAt(box, { x: 104, y: 96 }, 1)).toBe('nw')
    expect(handleAt(box, { x: 390, y: 330 }, 1)).toBe('se')
    expect(handleAt(box, { x: 386, y: 100 }, 1)).toBe('ne')
    expect(handleAt(box, { x: 100, y: 334 }, 1)).toBe('sw')
  })
  it('grabs an edge anywhere along it, and nothing inside or far away', () => {
    expect(handleAt(box, { x: 200, y: 102 }, 1)).toBe('n')
    expect(handleAt(box, { x: 200, y: 333 }, 1)).toBe('s')
    expect(handleAt(box, { x: 95, y: 200 }, 1)).toBe('w')
    expect(handleAt(box, { x: 392, y: 200 }, 1)).toBe('e')
    expect(handleAt(box, { x: 200, y: 200 }, 1)).toBeUndefined()
    expect(handleAt(box, { x: 200, y: 80 }, 1)).toBeUndefined()
  })
  it('measures the reach in screen pixels', () => {
    expect(handleAt(box, { x: 200, y: 80 }, 0.25)).toBe('n') // 20 world px is 5 screen px
    expect(handleAt(box, { x: 200, y: 108 }, 2)).toBeUndefined() // 8 world px is 16 screen px
  })
  it('places handles on the corners and edge midpoints', () => {
    expect(handlePoint(box, 'nw')).toEqual({ x: 100, y: 100 })
    expect(handlePoint(box, 'e')).toEqual({ x: 390, y: 215 })
    expect(handlePoint(box, 's')).toEqual({ x: 245, y: 330 })
  })
})

describe('resizeBox', () => {
  it('grows from the bottom-right corner, keeping the top-left fixed', () => {
    expect(resizeBox(box, { handle: 'se', delta: { x: 10, y: 20 } }, plain)).toEqual({ x: 100, y: 100, w: 300, h: 250 })
  })
  it('moves the left and top sides with their handles', () => {
    expect(resizeBox(box, { handle: 'nw', delta: { x: -10, y: 30 } }, plain)).toEqual({ x: 90, y: 130, w: 300, h: 200 })
    expect(resizeBox(box, { handle: 'w', delta: { x: 40, y: 99 } }, plain)).toEqual({ x: 140, y: 100, w: 250, h: 230 })
  })
  it('keeps the minimum size, with the opposite side fixed', () => {
    expect(resizeBox(box, { handle: 'nw', delta: { x: 500, y: 500 } }, plain)).toEqual({ x: 230, y: 230, w: 160, h: 100 })
  })
  it('keeps the ratio with Shift, following the larger change on a corner', () => {
    const next = resizeBox(box, { handle: 'se', delta: { x: 290, y: 0 } }, { ...plain, shift: true })
    expect(next).toEqual({ x: 100, y: 100, w: 580, h: 460 })
  })
  it('keeps the ratio from an edge by growing the other side around its centre', () => {
    const next = resizeBox(box, { handle: 'e', delta: { x: 290, y: 0 } }, { ...plain, shift: true })
    expect(next).toEqual({ x: 100, y: -15, w: 580, h: 460 })
  })
  it('keeps the ratio above the minimum', () => {
    const next = resizeBox(box, { handle: 'se', delta: { x: -500, y: -500 } }, { ...plain, shift: true })
    expect(next.w / next.h).toBeCloseTo(290 / 230)
    expect(next.w).toBeGreaterThanOrEqual(160)
    expect(next.h).toBeGreaterThanOrEqual(100)
  })
  it('resizes from the centre with Alt', () => {
    expect(resizeBox(box, { handle: 'e', delta: { x: 10, y: 0 } }, { ...plain, alt: true })).toEqual({ x: 90, y: 100, w: 310, h: 230 })
    expect(resizeBox(box, { handle: 'se', delta: { x: 5, y: 5 } }, { ...plain, alt: true })).toEqual({ x: 95, y: 95, w: 300, h: 240 })
  })
})
