import { savedCamera } from './board/machine'
import type { AppContext } from './appTypes'

/** The board on screen runs both machines; only the one its layout shows is drawn, and listens. */
export const whiteboardInput = ({ context }: { context: AppContext }) => ({
  morgan: context.morgan,
  boardId: context.boardId ?? '',
  viewport: { w: globalThis.innerWidth, h: globalThis.innerHeight },
  camera: savedCamera(context.boardId ?? ''),
  focus: context.focus,
})

export const taskboardInput = ({ context }: { context: AppContext }) => ({
  morgan: context.morgan,
  boardId: context.boardId ?? '',
  focus: context.focus,
})
