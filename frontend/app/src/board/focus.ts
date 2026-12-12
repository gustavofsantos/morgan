import type { Change } from './content'
import { center, noteBox } from './geometry'
import type { WhiteboardContext } from './types'

/**
 * Takes the camera to the note a search chose, selects it and starts its pulse, once the board's
 * content has it.
 */
export function arrive(ctx: WhiteboardContext, id: string | null): Change {
  if (id == null) return {}
  const note = ctx.notes[id]
  if (note == null) return { focus: id }
  const { zoom } = ctx.camera
  const middle = center(noteBox(note, ctx.heights))
  return {
    camera: { zoom, x: ctx.viewport.w / 2 - middle.x * zoom, y: ctx.viewport.h / 2 - middle.y * zoom },
    placed: true, selected: { kind: 'note', id }, pulse: id, focus: null,
  }
}
