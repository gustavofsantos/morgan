// Drawing a shape (#155): the box a click and a drag give, and the outline the tool shows.
import { describe, expect, it } from 'vitest'
import { clickBox, dragBox, shapeOutline } from './shapeDraw'

const NO = { shift: false, alt: false }
const size = { w: 160, h: 100 }
const at = (x: number, y: number) => ({ x, y })

describe('shape drawing', () => {
  it('centres the default size on a click', () => {
    expect(clickBox(at(400, 300), size)).toEqual({ x: 320, y: 250, w: 160, h: 100 })
  })

  it('draws the box between the press and the pointer, in any direction', () => {
    expect(dragBox({ from: at(100, 100), to: at(300, 240), size }, NO)).toEqual({ x: 100, y: 100, w: 200, h: 140 })
    expect(dragBox({ from: at(300, 240), to: at(100, 100), size }, NO)).toEqual({ x: 100, y: 100, w: 200, h: 140 })
    expect(dragBox({ from: at(300, 100), to: at(100, 240), size }, NO)).toEqual({ x: 100, y: 100, w: 200, h: 140 })
  })

  it('keeps the type’s ratio with Shift, growing to the larger reach', () => {
    const box = dragBox({ from: at(0, 0), to: at(320, 100), size }, { shift: true, alt: false })
    expect(box).toEqual({ x: 0, y: 0, w: 320, h: 200 })
    const up = dragBox({ from: at(500, 500), to: at(400, 300), size }, { shift: true, alt: false })
    expect(up).toEqual({ x: 500 - 320, y: 500 - 200, w: 320, h: 200 })
  })

  it('draws from the press as the centre with Alt', () => {
    expect(dragBox({ from: at(200, 200), to: at(260, 230), size }, { shift: false, alt: true })).toEqual({ x: 140, y: 170, w: 120, h: 60 })
  })

  it('never goes below the shape minimum', () => {
    expect(dragBox({ from: at(50, 50), to: at(55, 52), size }, NO)).toEqual({ x: 50, y: 50, w: 32, h: 32 })
    expect(dragBox({ from: at(50, 50), to: at(45, 40), size }, NO)).toEqual({ x: 18, y: 18, w: 32, h: 32 })
  })

  it('shows the draft while dragging, else the default size under the pointer, else nothing', () => {
    const view = { x: 100, y: 0, scale: 2 }
    const draft = { shape: 'diamond', x: 0, y: 0, w: 200, h: 120 }
    expect(shapeOutline({ draft, shape: 'rectangle', hover: at(1, 1), view })).toEqual({ shape: 'diamond', box: draft })
    // Board pixel (500, 300) at zoom 200% and offset 100 is the world point (200, 150).
    expect(shapeOutline({ draft: null, shape: 'cylinder', hover: at(500, 300), view })).toEqual({ shape: 'cylinder', box: { x: 140, y: 80, w: 120, h: 140 } })
    expect(shapeOutline({ draft: null, shape: 'cylinder', hover: null, view })).toBeNull()
  })
})
