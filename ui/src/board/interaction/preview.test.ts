// The gesture preview (#152): a drag updates the scene's preview every frame without touching the
// records, and the release commits one batch and clears it.
import { describe, expect, it, vi } from 'vitest'
import { createActor } from 'xstate'
import { createBoardView } from '../boardView'
import { moveNodes } from '../boardEdits'
import type { OpenBoard } from '../openBoard'
import { createSceneStore } from '../scene/store'
import { selectionMachine } from '../selection'
import { bindPreview } from './preview'

// Maya's launch checklist and a note beside it.
function launchBoard() {
  const write = vi.fn(() => new Promise(() => undefined))
  const scene = createSceneStore({ write })
  scene.load({
    b1: { type: 'board', title: 'Summer sale launch' },
    n1: { type: 'node', kind: 'doc', content_id: 'c-checklist', x: 0, y: 0, w: 290, h: 230, mode: 'minimized', z: 'a0' },
    n2: { type: 'node', kind: 'postit', content_id: 'c-note', x: 400, y: 0, w: 180, h: 150, mode: 'minimized', z: 'a1' },
  }, 0)
  const board = { id: 'b1', scene, view: createBoardView(scene, 'b1') } as unknown as OpenBoard
  return { board, write }
}

const point = (x: number, y: number) => ({ screen: { x, y }, world: { x, y } })

describe('gesture preview', () => {
  it('moves the dragged items in the preview each frame, then commits one batch on release', () => {
    const { board, write } = launchBoard()
    const selection = createActor(selectionMachine).start()
    selection.on('moveNodes', ({ ids, delta }) => moveNodes(board, ids, delta))
    const stop = bindPreview(selection, board)
    const recordChanged = vi.fn()
    board.scene.subscribeAll(recordChanged)
    const previewChanged = vi.fn()
    board.scene.preview.subscribe(previewChanged)

    selection.send({ type: 'SELECT', ids: ['n1', 'n2'] })
    selection.send({ type: 'PRESS_NODE', point: point(10, 10), id: 'n1', shift: false })
    for (let x = 20; x <= 60; x += 10) selection.send({ type: 'MOVE', point: point(x, 10) })
    expect(board.scene.preview.get('n2')).toEqual({ x: 450, y: 0, w: 180, h: 150 })
    expect(previewChanged).toHaveBeenCalledTimes(5)
    expect(recordChanged).not.toHaveBeenCalled()
    expect(board.scene.get('n2')?.fields.x).toBe(400)

    selection.send({ type: 'RELEASE', point: point(60, 10) })
    expect(write).toHaveBeenCalledTimes(1)
    expect(board.scene.get('n2')?.fields.x).toBe(450)
    expect(board.scene.preview.size).toBe(0)
    stop()
  })

  it('previews a resize, and clears when the gesture is cancelled or the binding stops', () => {
    const { board } = launchBoard()
    const selection = createActor(selectionMachine).start()
    const stop = bindPreview(selection, board)
    const node = { id: 'n1', kind: 'doc', mode: 'minimized', x: 0, y: 0, w: 290, h: 230 } as const
    selection.send({ type: 'PRESS_RESIZE', point: point(290, 230), nodes: [node], handle: 'se' })
    selection.send({ type: 'MOVE', point: point(310, 250) })
    expect(board.scene.preview.get('n1')).toEqual({ x: 0, y: 0, w: 310, h: 250 })
    selection.send({ type: 'CANCEL' })
    expect(board.scene.preview.has('n1')).toBe(false)
    selection.send({ type: 'PRESS_RESIZE', point: point(290, 230), nodes: [node], handle: 'se' })
    selection.send({ type: 'MOVE', point: point(300, 250) })
    stop()
    expect(board.scene.preview.size).toBe(0)
  })
})
