import { coreAvailable } from '../transport'
import { openBoard, openDefaultBoard, pollBoardChanges, saveChanges } from './core'
import { useActorRef, useSelector } from '@xstate/react'
import { useCallback, useSyncExternalStore } from 'react'
import { fromCallback, fromPromise } from 'xstate'
import { boardLoaderMachine } from './boardLoader'
import { A, automergeReady } from './automerge'
import { fromBase64 } from './base64'
import type { BoardDoc, ContentDoc } from './model'
import { BoardReplicas } from './replicas'
import { saveMachine } from './saveMachine'
import { reportEvent, startFrameMetrics } from '../telemetry'

export type { LoadedBoard } from './replicas'

const POLL_INTERVAL_MS = 250

export type BoardState =
  | { kind: 'loading' }
  | { kind: 'ready'; replicas: BoardReplicas }
  | { kind: 'home' }
  | { kind: 'knowledge' }
  | { kind: 'error'; message: string }

/** Ctrl+Shift+H or ⌘⇧H: from a board, back to Whiteboards. Capture phase, so the editor never sees it. */
export const isHomeShortcut = (event: KeyboardEvent) =>
  event.key.toLowerCase() === 'h' && (event.metaKey || event.ctrlKey) && event.shiftKey && !event.altKey

/** Loads the named board, or the launch board when `boardId` is null. */
async function loadBoard(boardId: string | null): Promise<{ replicas: BoardReplicas; cursor: number }> {
  const started = performance.now()
  const [snapshot] = await Promise.all([boardId ? openBoard(boardId) : openDefaultBoard(), automergeReady])
  const contents = new Map<string, A.Doc<ContentDoc>>()
  for (const [id, bytes] of Object.entries(snapshot.contents)) contents.set(id, A.load<ContentDoc>(fromBase64(bytes)))
  const replicas = new BoardReplicas({ id: snapshot.boardId, doc: A.load<BoardDoc>(fromBase64(snapshot.board)), contents })
  reportEvent('ui.board_open', {
    duration_ms: Math.round(performance.now() - started),
    board_id: snapshot.boardId,
    docs: contents.size + 1,
  })
  if (import.meta.env.DEV) void import('../perf/perfHarness').then((harness) => harness.attachBoard(replicas, started))
  return { replicas, cursor: snapshot.cursor }
}

/** Sends every unacknowledged change in one call, so the core stores them in one transaction. */
async function flush(replicas: BoardReplicas): Promise<void> {
  const pending = replicas.pending()
  if (pending.length === 0) return
  await saveChanges(pending)
  replicas.ack(pending)
}

const boardLoader = boardLoaderMachine.provide({
  guards: { insideApp: coreAvailable },
  actors: {
    load: fromPromise(({ input }) => loadBoard(input.boardId)),
    flush: fromPromise(({ input }) => (input.replicas ? flush(input.replicas) : Promise.resolve())),
    sync: fromCallback(({ input }) => {
      const { replicas } = input
      if (!replicas) return undefined
      const boardId = replicas.snapshot().id
      let cursor = input.cursor
      let polling = false
      let stopped = false
      const poll = async () => {
        if (polling) return
        polling = true
        try {
          const update = await pollBoardChanges(boardId, cursor)
          if (stopped) return
          replicas.receive(update.docs.map(({ docId, changes }) => ({ docId, bytes: fromBase64(changes) })))
          cursor = update.cursor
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
    }),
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
  const { replicas, error } = snapshot.context
  const switchTo = (boardId: string) => loader.send({ type: 'SWITCH', boardId })
  const goHome = () => loader.send({ type: 'HOME' })
  const goKnowledge = () => loader.send({ type: 'KNOWLEDGE' })
  const nav = { switchTo, goHome, goKnowledge }
  const notice = snapshot.matches('ready') || snapshot.matches('home') ? error : ''
  if (snapshot.matches('ready') && replicas) return { state: { kind: 'ready', replicas }, ...nav, notice }
  if (snapshot.matches('home')) return { state: { kind: 'home' }, ...nav, notice }
  if (snapshot.matches('knowledge')) return { state: { kind: 'knowledge' }, ...nav, notice }
  if (snapshot.matches('failed')) return { state: { kind: 'error', message: error }, ...nav, notice }
  return { state: { kind: 'loading' }, ...nav, notice }
}

export type BoardSession = {
  doc: BoardDoc
  /** Last save error; local changes are kept and retried. Null when saving works. */
  saveError: string | null
}

/** Live docs of an open board, saved to the core in the background. */
export function useBoardSession(replicas: BoardReplicas): BoardSession {
  const doc = useSyncExternalStore(replicas.subscribe, () => replicas.snapshot().doc)
  const saver = useActorRef(
    saveMachine.provide({
      actors: {
        flush: fromPromise(() => flush(replicas)),
        changes: fromCallback(({ sendBack }) => replicas.subscribe(() => sendBack({ type: 'CHANGED' }))),
      },
    }),
  )
  const saveError = useSelector(saver, (snapshot) => snapshot.context.error)
  return { doc, saveError }
}

/** Subscribe to one content document, optionally selecting a stable primitive value. */
export function useContent<T>(replicas: BoardReplicas, id: string, select: (doc: ContentDoc | undefined) => T): T {
  const subscribe = useCallback((listener: () => void) => replicas.subscribeContent(id, listener), [replicas, id])
  return useSyncExternalStore(subscribe, () => select(replicas.snapshot().contents.get(id)))
}
