import { savedCamera } from './board/machine'
import type { Morgan } from '@morgan/client'
import type { BoardContent } from '@morgan/protocol'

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
  : { morgan: context.morgan, text: context.current?.board.address ?? '', done: 'Address copied' })

export interface SendInput { morgan: Morgan; note: string; board: string | null; from: string; title: string }

/** Sending a note: where it goes, and the whiteboard it leaves. */
export const sendInput = ({ context, event }: Args): SendInput => {
  const to = event.type === 'sendNote' ? event : { note: '', board: null }
  const title = context.boards.find((board) => board.id === to.board)?.title ?? ''
  return { morgan: context.morgan, note: to.note, board: to.board, from: context.boardId ?? '', title }
}

/** What a task made from a note leads to: its taskboard opens, with Undo and the way back; a new taskboard asks for its name. */
export function arrive(sent: { board: string; from: string; title: string | null; changes: string[]; key: string }): AppEvent[] {
  const toast: AppEvent = {
    type: 'toast', text: `${sent.key} created in ${sent.title ?? 'a new kanban'}`, changes: sent.changes,
    open: { board: sent.from, label: 'Back to the whiteboard' },
  }
  return [{ type: 'open', id: sent.board }, toast, ...(sent.title == null ? [{ type: 'editTitle' } as const] : [])]
}

/** Início's boards and, by board, the notes its thumbnail draws. */
export const shelf = (contents: BoardContent[]) => ({
  boards: contents.map((content) => content.board),
  thumbs: Object.fromEntries(contents.map((content) => [content.board.id, { notes: content.notes, tasks: content.tasks }])),
})
