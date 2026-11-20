import * as A from '@automerge/automerge/slim'
import { automergeWasmBase64 } from '@automerge/automerge/automerge.wasm.base64'
import { beforeAll, describe, expect, it } from 'vitest'
import { connectionPainter } from './connectionPreview'
import { scalar, type BoardDoc } from './model'

beforeAll(() => A.initializeBase64Wasm(automergeWasmBase64))

const node = (x: number, y: number) => ({
  kind: scalar('doc'), content_id: scalar('c'), x, y, w: 100, h: 100, mode: scalar('minimized'), z: scalar('a0'),
})

function setup() {
  const doc = A.from<BoardDoc>({
    meta: { title: scalar('b') },
    nodes: { a: node(0, 0), b: { ...node(300, 0), z: scalar('a1') } },
    connections: { e: { from_node: scalar('a'), to_node: scalar('b') } },
  })
  const world = document.createElement('div')
  world.innerHTML = `<g data-edge-id="e"><line></line><line></line></g><div data-edge-chip="e"></div><line data-edge-draft></line>`
  const line = world.querySelector('line')!
  return { doc, world, line, chip: world.querySelector<HTMLElement>('[data-edge-chip]')!, draftLine: world.querySelector('[data-edge-draft]')!, paint: connectionPainter(world) }
}

describe('connection painter', () => {
  it('does nothing when idle', () => {
    const { doc, line, paint } = setup()
    paint(doc, null, null, null)
    expect(line.getAttribute('x1')).toBeNull()
  })

  it('follows a dragged node and its label chip in the same frame', () => {
    const { doc, line, chip, paint } = setup()
    paint(doc, { ids: ['a'], offset: { x: 0, y: 200 } }, null, null)
    expect(Number(line.getAttribute('y1'))).toBeGreaterThan(100)
    expect(chip.style.top).not.toBe('')
  })

  it('follows a resized node, then settles when the gesture ends', () => {
    const { doc, line, paint } = setup()
    paint(doc, null, { id: 'b', w: 100, h: 400 }, null)
    const during = line.getAttribute('y2')
    paint(doc, null, null, null)
    expect(line.getAttribute('y2')).not.toBe(during)
  })

  it('shows and hides the draft line while connecting', () => {
    const { doc, draftLine, paint } = setup()
    paint(doc, null, null, { from: 'a', point: { x: 500, y: 500 } })
    expect(draftLine.getAttribute('visibility')).toBe('visible')
    expect(draftLine.getAttribute('x2')).toBe('500')
    paint(doc, null, null, null)
    expect(draftLine.getAttribute('visibility')).toBe('hidden')
  })

  it('hides the draft when its source node is gone', () => {
    const { doc, draftLine, paint } = setup()
    paint(doc, null, null, { from: 'missing', point: { x: 1, y: 1 } })
    expect(draftLine.getAttribute('visibility')).toBe('hidden')
  })
})
