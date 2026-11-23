// A resize in progress shows on mounted components through CSS variables (#152, #158).
import { describe, expect, it } from 'vitest'
import { resizePainter } from './resizePaint'

function world() {
  const element = document.createElement('div')
  element.innerHTML = '<div data-node-id="note"></div><div data-node-id="checklist"></div>'
  const node = (id: string) => element.querySelector<HTMLElement>(`[data-node-id="${id}"]`)!
  return { element, node }
}

describe('resize painter', () => {
  it('paints every resized item, follows the gesture and clears when it ends', () => {
    const { element, node } = world()
    const paint = resizePainter(element)
    const first = [{ id: 'note', x: 0, y: 0, w: 360, h: 300 }, { id: 'checklist', x: 400, y: 0, w: 580, h: 460 }]
    paint(first)
    expect(node('note').style.getPropertyValue('--node-preview-w')).toBe('360px')
    expect(node('checklist').style.getPropertyValue('--node-preview-x')).toBe('400px')
    paint(first)
    paint([{ ...first[0], w: 380 }, first[1]])
    expect(node('note').style.getPropertyValue('--node-preview-w')).toBe('380px')
    paint([{ id: 'checklist', x: 0, y: 0, w: 300, h: 230 }])
    expect(node('note').style.getPropertyValue('--node-preview-w')).toBe('')
    expect(node('checklist').style.getPropertyValue('--node-preview-w')).toBe('300px')
    paint(null)
    expect(node('checklist').style.getPropertyValue('--node-preview-w')).toBe('')
  })
})
