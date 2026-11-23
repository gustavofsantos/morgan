// Keeps the scene's gesture preview (scene/preview.ts) in step with the selection machine (#152):
// while a drag moves the selection or a handle resizes an item, the preview holds their boxes every
// frame; when the gesture ends it is cleared, in the same tick as the one batch the release commits.
import type { ActorRefFrom } from 'xstate'
import type { OpenBoard } from '../openBoard'
import type { PreviewBox } from '../scene/preview'
import type { selectionMachine } from '../selection'
import type { BoardView } from '../boardView'
import type { Point } from './transform'

type Gesture = { ids: readonly string[]; drag: Point | null; resize: readonly (PreviewBox & { id: string })[] | null }

/** The boxes a gesture shows: the dragged items moved by the offset, or the resized items' boxes. */
export function previewBoxes(view: BoardView, gesture: Gesture): Map<string, PreviewBox> {
  const boxes = new Map<string, PreviewBox>()
  if (gesture.resize) {
    for (const { id, x, y, w, h } of gesture.resize) boxes.set(id, { x, y, w, h })
    return boxes
  }
  const { drag } = gesture
  if (!drag) return boxes
  for (const id of gesture.ids) {
    const node = view.item(id)
    if (node) boxes.set(id, { x: node.x + drag.x, y: node.y + drag.y, w: node.w, h: node.h })
  }
  return boxes
}

export function bindPreview(selection: ActorRefFrom<typeof selectionMachine>, board: OpenBoard): () => void {
  let last: { drag: Point | null; resize: Gesture['resize'] } = { drag: null, resize: null }
  const subscription = selection.subscribe((snapshot) => {
    const { ids, offset, resizePreview } = snapshot.context
    const drag = snapshot.matches('dragging') ? offset : null
    if (drag === last.drag && resizePreview === last.resize) return
    last = { drag, resize: resizePreview }
    board.scene.preview.set(previewBoxes(board.view.getSnapshot(), { ids, drag, resize: resizePreview }))
  })
  return () => {
    subscription.unsubscribe()
    board.scene.preview.clear()
  }
}
