import { describe, expect, it, vi } from 'vitest'
import { createBoardView } from './boardView'
import { createSceneStore } from './scene/store'

// The sample shop: the Summer sale launch board with a checklist and a returns doc.
function scene() {
  const store = createSceneStore({ write: () => new Promise(() => undefined) })
  store.load({
    'b-launch': { type: 'board', title: 'Summer sale launch' },
    n1: { type: 'node', kind: 'doc', content_id: 'c-launch', x: 0, y: 0, w: 290, h: 230, mode: 'minimized', z: 'a0' },
    n2: { type: 'node', kind: 'doc', content_id: 'c-returns', x: 400, y: 0, w: 290, h: 230, mode: 'minimized', z: 'a1' },
    e1: { type: 'connector', from: { id: 'n1' }, to: { id: 'n2' }, label: 'feeds' },
  }, 1)
  return store
}

describe('board view', () => {
  it('shows the nodes, connections and title, and keeps one snapshot until the scene changes', () => {
    const store = scene()
    const view = createBoardView(store, 'b-launch')
    const first = view.getSnapshot()
    expect(first.title).toBe('Summer sale launch')
    expect(first.nodes.map((node) => node.id)).toEqual(['n1', 'n2'])
    expect(first.edges).toEqual([{ id: 'e1', from: 'n1', to: 'n2', label: 'feeds' }])
    expect(first.node('n2')?.contentId).toBe('c-returns')
    expect(view.getSnapshot()).toBe(first)
  })

  it('tells listeners about a change and keeps the objects of untouched nodes', () => {
    const store = scene()
    const view = createBoardView(store, 'b-launch')
    const before = view.getSnapshot()
    const listener = vi.fn()
    const stop = view.subscribe(listener)
    store.applyLocal([{ recordId: 'n2', recordType: 'node', set: { x: 440 } }])
    expect(listener).toHaveBeenCalledTimes(1)
    const after = view.getSnapshot()
    expect(after).not.toBe(before)
    expect(after.node('n1')).toBe(before.node('n1'))
    expect(after.node('n2')?.x).toBe(440)
    stop()
    store.applyLocal([{ recordId: 'n1', recordType: 'node', set: { x: 10 } }])
    expect(listener).toHaveBeenCalledTimes(1)
  })

  it('has an empty title when the board record has none', () => {
    const store = createSceneStore({ write: () => Promise.resolve() })
    expect(createBoardView(store, 'b-launch').getSnapshot().title).toBe('')
  })
})
