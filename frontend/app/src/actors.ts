import type { Morgan, MorganClient } from '@morgan/client'
import type { Layout } from '@morgan/protocol'
import { fromCallback, fromPromise } from 'xstate'

import type { Toast } from './appTypes'
import type { SendInput } from './inputs'

/** What the app hears from Morgan, turned into machine events. */
export type Heard =
  | { type: 'changed'; boards: string[] }
  | { type: 'reconnected' }
  | { type: 'openAddress'; uri: string }

export const listen = fromCallback<{ type: 'noop' }, { client: MorganClient }, Heard>(
  ({ sendBack, input }) => {
    const stopSignals = input.client.subscribe((signal) => {
      if (signal.kind === 'event') sendBack({ type: 'changed', boards: signal.event.boards })
      if (signal.kind === 'reconnected') sendBack({ type: 'reconnected' })
    })
    const stopOpen = input.client.onOpen((uri) => sendBack({ type: 'openAddress', uri }))
    return () => {
      stopSignals()
      stopOpen()
    }
  },
)

/** The boards of Início with their notes, for the thumbnails. */
export const listBoards = fromPromise(({ input }: { input: { morgan: Morgan } }) => input.morgan.previews())

export const openBoard = fromPromise(({ input }: { input: { morgan: Morgan; id: string } }) =>
  input.morgan.openBoard(input.id))

export const createBoard = fromPromise(({ input }: { input: { morgan: Morgan; layout: Layout } }) =>
  input.morgan.createBoard('', input.layout))

export const archiveBoard = fromPromise(({ input }: { input: { morgan: Morgan; id: string } }) =>
  input.morgan.archiveBoard(input.id))

export const renameBoard = fromPromise(({ input }: { input: { morgan: Morgan; id: string; title: string } }) =>
  input.morgan.renameBoard(input.id, input.title))

/** Sends a note to a taskboard, making the taskboard first when none was chosen; all of it is one Desfazer. */
export const sendNote = fromPromise(async ({ input }: { input: SendInput }) => {
  const made = input.board == null ? await input.morgan.createBoard('', 'taskboard') : null
  const board = input.board ?? made?.value.id ?? ''
  const sent = await input.morgan.sendNote(input.note, board)
  const changes = [...(made == null ? [] : [made.change.id]), sent.change.id]
  return { board, from: input.from, title: made == null ? input.title : null, changes }
})

export interface UndoInput { morgan: Morgan; changes: string[]; revert?: boolean; confirm?: boolean }

/** The notice that asks again, when items were edited since an agent's work. */
export const askAgain = (toast: Toast | null) => ({
  type: 'toast' as const, text: 'Algumas notas foram editadas depois. Reverter mesmo assim?', changes: toast?.changes ?? [], revert: true, confirm: true,
})

/**
 * One change is an Undo; an agent's whole work goes back as one Revert. A Reverter first asks the daemon which
 * of the items were edited after the work: if any were, nothing is undone and they are returned for the notice.
 */
export const undoChange = fromPromise(async ({ input }: { input: UndoInput }): Promise<{ conflicts: string[] }> => {
  if (input.revert === true && input.confirm !== true) {
    const conflicts = await input.morgan.changeConflicts(input.changes)
    if (conflicts.length > 0) return { conflicts }
  }
  if (input.changes.length === 1) await input.morgan.undo(input.changes[0])
  else await input.morgan.revert(input.changes)
  return { conflicts: [] }
})

/** Copies, and answers with the notice to show. */
export const copyText = fromPromise(async ({ input }: { input: { morgan: Morgan; text: string; done: string } }) => {
  await input.morgan.client.copyText(input.text)
  return input.done
})

/** The board id in a `morgan://board/<id>` address, if it is one. */
export function boardId(uri: string): string | null {
  const match = /^morgan:\/\/board\/([\w-]+)\/?$/.exec(uri)
  return match == null ? null : match[1]
}

export function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
