import { describe, expect, it } from 'vitest'
import type { BoardView } from './boardView'
import { connectionPainter } from './connectionPreview'
import type { BoardNode } from './model'
import { connection, fakeView } from '../test/boardView'

const node = (id: string, x: number, y: number): BoardNode => ({ id, kind: 'doc', contentId: 'c', x, y, w: 100, h: 100, mode: 'minimized', z: 'a0' })

const viewOf = (nodes: BoardNode[]): BoardView => fakeView(nodes, { edges: [connection('e', { from: 'a', to: 'b', label: 'ships after' })] })

// The lines are on the canvas (#151); the painter only moves the DOM label chips during a gesture.
function setup() {
  const view = viewOf([node('a', 0, 0), { ...node('b', 300, 0), z: 'a1' }])
  const world = document.createElement('div')
  world.innerHTML = `<div data-edge-chip="e"></div>`
  return { view, chip: world.querySelector<HTMLElement>('[data-edge-chip]')!, paint: connectionPainter(world) }
}

const previewOf = (boxes: Record<string, { x: number; y: number; w: number; h: number }>) => {
  const map = new Map(Object.entries(boxes))
  return { get: (id: string) => map.get(id), has: (id: string) => map.has(id), size: map.size }
}
const none = previewOf({})

describe('connection label painter', () => {
  it('does nothing when idle', () => {
    const { view, chip, paint } = setup()
    paint(view, none)
    expect(chip.style.top).toBe('')
  })

  it('follows a dragged node in the same frame', () => {
    const { view, chip, paint } = setup()
    paint(view, previewOf({ a: { x: 0, y: 200, w: 100, h: 100 } }))
    expect(Number.parseFloat(chip.style.top)).toBeGreaterThan(100)
  })

  it('follows a resized node, then settles when the gesture ends', () => {
    const { view, chip, paint } = setup()
    paint(view, previewOf({ b: { x: 300, y: 0, w: 100, h: 400 } }))
    const during = chip.style.top
    paint(view, none)
    expect(chip.style.top).not.toBe(during)
  })
})
