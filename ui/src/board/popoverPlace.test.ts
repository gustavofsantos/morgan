import { describe, expect, it } from 'vitest'
import { popoverPosition } from './popoverPlace'

const size = { width: 300, height: 200 }
const viewport = { width: 1200, height: 800 }

describe('popoverPosition', () => {
  it('sits to the right of the element, top-aligned', () => {
    expect(popoverPosition({ left: 100, top: 120, right: 280 }, size, viewport)).toEqual({ left: 292, top: 120 })
  })

  it('flips to the left when the right side has no room', () => {
    expect(popoverPosition({ left: 800, top: 120, right: 980 }, size, viewport)).toEqual({ left: 488, top: 120 })
  })

  it('stays inside the window', () => {
    expect(popoverPosition({ left: 100, top: 700, right: 280 }, size, viewport).top).toBe(592)
    expect(popoverPosition({ left: 100, top: -50, right: 280 }, size, viewport).top).toBe(8)
    expect(popoverPosition({ left: 0, top: 0, right: 1190 }, size, viewport).left).toBe(8)
  })

  it('goes to the top right when the element is not on screen', () => {
    expect(popoverPosition(null, size, viewport)).toEqual({ left: 884, top: 72 })
  })
})
