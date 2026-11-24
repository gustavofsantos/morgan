import { describe, expect, it } from 'vitest'
import { fitGrid, fontSizeFor, sameGrid } from './grid'
import { createZoomStore } from './zoom'

describe('terminal geometry', () => {
  it('fits 80×24 in the default node and 20×5 in the smallest', () => {
    expect(fitGrid({ w: 656, h: 424 }, { w: 8, h: 16 })).toEqual({ cols: 80, rows: 24 })
    expect(fitGrid({ w: 176, h: 120 }, { w: 8, h: 16 })).toEqual({ cols: 20, rows: 5 })
  })

  it('never goes below 20×5, however small the box or odd the cell', () => {
    expect(fitGrid({ w: 40, h: 40 }, { w: 8, h: 16 })).toEqual({ cols: 20, rows: 5 })
    expect(fitGrid({ w: 656, h: 424 }, { w: 0, h: 0 }).cols).toBeGreaterThan(80)
  })

  it('sets the font from the settled zoom and compares grids', () => {
    expect(fontSizeFor(1)).toBe(13)
    expect(fontSizeFor(0.5)).toBe(6.5)
    expect(fontSizeFor(2.25)).toBe(29.25)
    expect(fontSizeFor(0.01)).toBe(4)
    expect(sameGrid({ cols: 80, rows: 24 }, { cols: 80, rows: 24 })).toBe(true)
    expect(sameGrid({ cols: 80, rows: 24 }, { cols: 81, rows: 24 })).toBe(false)
  })
})

describe('the zoom store', () => {
  it('notifies once per change and not for the same value', () => {
    const store = createZoomStore()
    let calls = 0
    const stop = store.subscribe(() => calls++)
    store.set({ scale: 1, settled: true })
    store.set({ scale: 2, settled: false })
    store.set({ scale: 2, settled: false })
    store.set({ scale: 2, settled: true })
    expect(calls).toBe(2)
    expect(store.getSnapshot()).toEqual({ scale: 2, settled: true })
    stop()
    store.set({ scale: 3, settled: true })
    expect(calls).toBe(2)
  })
})
