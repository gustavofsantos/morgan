import { describe, expect, it } from 'vitest'
import type { BoardView } from './boardView'
import { connectionPainter } from './connectionPreview'
import type { BoardNode } from './model'

const node = (id: string, x: number, y: number): BoardNode => ({ id, kind: 'doc', contentId: 'c', x, y, w: 100, h: 100, mode: 'minimized', z: 'a0' })

function viewOf(nodes: BoardNode[]): BoardView {
  return { nodes, edges: [{ id: 'e', from: 'a', to: 'b', label: '' }], title: '', node: (id) => nodes.find((item) => item.id === id) }
}

function setup() {
  const view = viewOf([node('a', 0, 0), { ...node('b', 300, 0), z: 'a1' }])
  const world = document.createElement('div')
  world.innerHTML = `<g data-edge-id="e"><line></line><line></line></g><div data-edge-chip="e"></div><line data-edge-draft></line>`
  const line = world.querySelector('line')!
  return { view, world, line, chip: world.querySelector<HTMLElement>('[data-edge-chip]')!, draftLine: world.querySelector('[data-edge-draft]')!, paint: connectionPainter(world) }
}

describe('connection painter', () => {
  it('does nothing when idle', () => {
    const { view, line, paint } = setup()
    paint(view, null, null, null)
    expect(line.getAttribute('x1')).toBeNull()
  })

  it('follows a dragged node and its label chip in the same frame', () => {
    const { view, line, chip, paint } = setup()
    paint(view, { ids: ['a'], offset: { x: 0, y: 200 } }, null, null)
    expect(Number(line.getAttribute('y1'))).toBeGreaterThan(100)
    expect(chip.style.top).not.toBe('')
  })

  it('follows a resized node, then settles when the gesture ends', () => {
    const { view, line, paint } = setup()
    paint(view, null, { id: 'b', w: 100, h: 400 }, null)
    const during = line.getAttribute('y2')
    paint(view, null, null, null)
    expect(line.getAttribute('y2')).not.toBe(during)
  })

  it('shows and hides the draft line while connecting', () => {
    const { view, draftLine, paint } = setup()
    paint(view, null, null, { from: 'a', point: { x: 500, y: 500 } })
    expect(draftLine.getAttribute('visibility')).toBe('visible')
    expect(draftLine.getAttribute('x2')).toBe('500')
    paint(view, null, null, null)
    expect(draftLine.getAttribute('visibility')).toBe('hidden')
  })

  it('hides the draft when its source node is gone', () => {
    const { view, draftLine, paint } = setup()
    paint(view, null, null, { from: 'missing', point: { x: 1, y: 1 } })
    expect(draftLine.getAttribute('visibility')).toBe('hidden')
  })
})
