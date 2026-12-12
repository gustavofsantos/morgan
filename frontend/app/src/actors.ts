import type { Morgan, MorganClient } from '@morgan/client'
import type { Layout } from '@morgan/protocol'
import { fromCallback, fromPromise } from 'xstate'

/** What the app hears from Morgan, turned into machine events. */
export type Heard =
  | { type: 'changed'; boards: string[] }
  | { type: 'reconnected' }
  | { type: 'openAddress'; uri: string }

export const listen = fromCallback<{ type: 'noop' }, { client: MorganClient }, Heard>(
  ({ sendBack, input }) => {
    const stopSignals = input.client.subscribe((signal) =>
      sendBack(signal.kind === 'event' ? { type: 'changed', boards: signal.event.boards } : { type: 'reconnected' }))
    const stopOpen = input.client.onOpen((uri) => sendBack({ type: 'openAddress', uri }))
    return () => {
      stopSignals()
      stopOpen()
    }
  },
)

export const listBoards = fromPromise(({ input }: { input: { morgan: Morgan } }) => input.morgan.listBoards())

export const openBoard = fromPromise(({ input }: { input: { morgan: Morgan; id: string } }) =>
  input.morgan.openBoard(input.id))

export const createBoard = fromPromise(({ input }: { input: { morgan: Morgan; layout: Layout } }) =>
  input.morgan.createBoard('', input.layout))

export const archiveBoard = fromPromise(({ input }: { input: { morgan: Morgan; id: string } }) =>
  input.morgan.archiveBoard(input.id))

export const renameBoard = fromPromise(({ input }: { input: { morgan: Morgan; id: string; title: string } }) =>
  input.morgan.renameBoard(input.id, input.title))

export const undoChange = fromPromise(({ input }: { input: { morgan: Morgan; change: string } }) =>
  input.morgan.undo(input.change))

export const copyText = fromPromise(({ input }: { input: { morgan: Morgan; text: string } }) =>
  input.morgan.client.copyText(input.text))

/** The board id in a `morgan://board/<id>` address, if it is one. */
export function boardId(uri: string): string | null {
  const match = /^morgan:\/\/board\/([\w-]+)\/?$/.exec(uri)
  return match == null ? null : match[1]
}

export function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
