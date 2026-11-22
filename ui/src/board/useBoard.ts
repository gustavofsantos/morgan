import { coreAvailable } from '../transport'
import { useActorRef, useSelector } from '@xstate/react'
import { useCallback, useSyncExternalStore } from 'react'
import { fromCallback, fromPromise } from 'xstate'
import { boardLoaderMachine } from './boardLoader'
import type { ContentDoc } from './content'
import type { OpenBoard } from './openBoard'
import type { BoardReplicas } from './replicas'
import { openBoardScene, pollBoardScene } from './scene/boardScene'
import { saveMachine } from './saveMachine'
import { reportEvent, startFrameMetrics } from '../telemetry'

export type { LoadedBoard } from './replicas'

const POLL_INTERVAL_MS = 250

export type BoardState =
  | { kind: 'loading' }
  | { kind: 'ready'; board: OpenBoard }
  | { kind: 'home' }
  | { kind: 'knowledge' }
  | { kind: 'error'; message: string }

/** Ctrl+Shift+H or ⌘⇧H: from a board, back to Whiteboards. Capture phase, so the editor never sees it. */
export const isHomeShortcut = (event: KeyboardEvent) =>
  event.key.toLowerCase() === 'h' && (event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey

/** Loads the named board, or the launch board when `boardId` is null. */
async function loadBoard(boardId: string | null): Promise<OpenBoard> {
  const started = performance.now()
  const board = await openBoardScene(boardId)
  reportEvent('ui.board_open', {
    duration_ms: Math.round(performance.now() - started),
    board_id: board.id,
    docs: board.replicas.snapshot().contents.size,
    records: board.scene.records().length,
  })
  if (import.meta.env.DEV) void import('../perf/perfHarness').then((harness) => harness.attachBoard(board, started))
  return board
}

/** Polls the open board until stopped. A failed poll keeps the cursor, so the next one retries the same range. */
function syncBoard(board: OpenBoard): () => void {
  let polling = false
  let stopped = false
  const poll = async () => {
    if (polling || stopped) return
    polling = true
    try {
      await pollBoardScene(board)
    } catch {
      // Keep the cursor on failure so the next poll retries the same range.
    } finally {
      polling = false
    }
  }
  const interval = window.setInterval(() => void poll(), POLL_INTERVAL_MS)
  return () => {
    stopped = true
    window.clearInterval(interval)
  }
}

const boardLoader = boardLoaderMachine.provide({
  guards: { insideApp: coreAvailable },
  actors: {
    load: fromPromise(({ input }) => loadBoard(input.boardId)),
    flush: fromPromise(({ input }) => (input.board ? input.board.saves.idle() : Promise.resolve())),
    sync: fromCallback(({ input }) => (input.board ? syncBoard(input.board) : undefined)),
    shortcut: fromCallback(({ sendBack }) => {
      const onKey = (event: KeyboardEvent) => {
        if (!isHomeShortcut(event)) return
        event.preventDefault()
        sendBack({ type: 'HOME' })
      }
      window.addEventListener('keydown', onKey, true)
      return () => window.removeEventListener('keydown', onKey, true)
    }),
    frameMetrics: fromCallback(() => startFrameMetrics()),
  },
})

export type BoardLoader = {
  state: BoardState
  /** Opens another board, storing this one's unsaved edits first. */
  switchTo: (boardId: string) => void
  /** Stores this board's unsaved edits, then shows Whiteboards. */
  goHome: () => void
  /** Shows Knowledge, from Whiteboards. */
  goKnowledge: () => void
  /** Why the last switch or trip home did not happen; empty when there is none. */
  notice: string
}

export function useBoardLoader(): BoardLoader {
  const loader = useActorRef(boardLoader)
  const snapshot = useSelector(loader, (state) => state)
  const { board, error } = snapshot.context
  const switchTo = (boardId: string) => loader.send({ type: 'SWITCH', boardId })
  const goHome = () => loader.send({ type: 'HOME' })
  const goKnowledge = () => loader.send({ type: 'KNOWLEDGE' })
  const nav = { switchTo, goHome, goKnowledge }
  const notice = snapshot.matches('ready') || snapshot.matches('home') ? error : ''
  if (snapshot.matches('ready') && board) return { state: { kind: 'ready', board }, ...nav, notice }
  if (snapshot.matches('home')) return { state: { kind: 'home' }, ...nav, notice }
  if (snapshot.matches('knowledge')) return { state: { kind: 'knowledge' }, ...nav, notice }
  if (snapshot.matches('failed')) return { state: { kind: 'error', message: error }, ...nav, notice }
  return { state: { kind: 'loading' }, ...nav, notice }
}

export type BoardSession = {
  /** Last content save error; local changes are kept and retried. Null when saving works. */
  saveError: string | null
  /** Why the core refused the last board edit, which was rolled back; empty when none. */
  rejected: string
}

/** Saves an open board's content docs in the background (its board edits go out per batch), and reports failures. */
export function useBoardSession(board: OpenBoard): BoardSession {
  const saver = useActorRef(
    saveMachine.provide({
      actors: {
        flush: fromPromise(() => board.saves.saveContents()),
        changes: fromCallback(({ sendBack }) => board.replicas.subscribe(() => sendBack({ type: 'CHANGED' }))),
      },
    }),
  )
  const saveError = useSelector(saver, (snapshot) => snapshot.context.error)
  const rejected = useSyncExternalStore(board.rejections.subscribe, board.rejections.get)
  return { saveError, rejected }
}

/** Subscribe to one content document, optionally selecting a stable primitive value. */
export function useContent<T>(replicas: BoardReplicas, id: string, select: (doc: ContentDoc | undefined) => T): T {
  const subscribe = useCallback((listener: () => void) => replicas.subscribeContent(id, listener), [replicas, id])
  return useSyncExternalStore(subscribe, () => select(replicas.snapshot().contents.get(id)))
}
