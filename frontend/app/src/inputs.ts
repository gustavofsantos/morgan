import { savedCamera } from './board/machine'
import type { AppContext, AppEvent } from './appTypes'

/** What the app's actors start with. */
type Args = { context: AppContext; event: AppEvent }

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

export const createInput = ({ context, event }: Args) => ({
  morgan: context.morgan,
  layout: event.type === 'create' ? event.layout : 'whiteboard' as const,
})

export const renameInput = ({ context, event }: Args) => ({
  morgan: context.morgan,
  id: context.boardId ?? '',
  title: event.type === 'rename' ? event.title : '',
})

/** Copies what was asked, or the address of the board on screen. */
export const copyInput = ({ context, event }: Args) => (event.type === 'copyText'
  ? { morgan: context.morgan, text: event.text, done: event.done }
  : { morgan: context.morgan, text: context.current?.board.address ?? '', done: 'Endereço copiado' })
