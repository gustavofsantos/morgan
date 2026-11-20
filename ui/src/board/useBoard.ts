import { invoke, isTauri } from '@tauri-apps/api/core'
import { useActorRef, useSelector } from '@xstate/react'
import { useSyncExternalStore } from 'react'
import { fromCallback, fromPromise } from 'xstate'
import { boardLoaderMachine } from './boardLoader'
import { A, automergeReady } from './automerge'
import { fromBase64, toBase64 } from './base64'
import type { BoardDoc, ContentDoc } from './model'
import { BoardReplicas, type LoadedBoard } from './replicas'
import { saveMachine } from './saveMachine'
import { reportEvent, startFrameMetrics } from '../telemetry'

export type { LoadedBoard } from './replicas'

type BoardSnapshot = { boardId: string; board: string; contents: Record<string, string>; cursor: number }
type BoardUpdates = { cursor: number; docs: { docId: string; changes: string }[] }
const POLL_INTERVAL_MS = 250

export type BoardState =
  | { kind: 'loading' }
  | { kind: 'ready'; replicas: BoardReplicas }
  | { kind: 'error'; message: string }

async function loadDefaultBoard(): Promise<{ replicas: BoardReplicas; cursor: number }> {
  const started = performance.now()
  const [snapshot] = await Promise.all([invoke<BoardSnapshot>('open_default_board'), automergeReady])
  const contents = new Map<string, A.Doc<ContentDoc>>()
  for (const [id, bytes] of Object.entries(snapshot.contents)) contents.set(id, A.load<ContentDoc>(fromBase64(bytes)))
  const replicas = new BoardReplicas({ id: snapshot.boardId, doc: A.load<BoardDoc>(fromBase64(snapshot.board)), contents })
  reportEvent('ui.board_open', {
    duration_ms: Math.round(performance.now() - started),
    board_id: snapshot.boardId,
    docs: contents.size + 1,
  })
  return { replicas, cursor: snapshot.cursor }
}

/** Sends every unacknowledged change in one call, so the core stores them in one transaction. */
async function flush(replicas: BoardReplicas): Promise<void> {
  const pending = replicas.pending()
  if (pending.length === 0) return
  const docs = pending.map(({ docId, bytes }) => ({ docId, changes: toBase64(bytes) }))
  await invoke('save_changes', { docs })
  replicas.ack(pending)
}

const boardLoader = boardLoaderMachine.provide({
  guards: { insideApp: () => isTauri() },
  actors: {
    load: fromPromise(loadDefaultBoard),
    sync: fromCallback(({ input }) => {
      const { replicas } = input
      if (!replicas) return undefined
      const boardId = replicas.snapshot().id
      let cursor = input.cursor
      let polling = false
      let stopped = false
      const interval = window.setInterval(async () => {
        if (polling) return
        polling = true
        try {
          const update = await invoke<BoardUpdates>('poll_board_changes', { boardId, cursor })
          if (stopped) return
          replicas.receive(update.docs.map(({ docId, changes }) => ({ docId, bytes: fromBase64(changes) })))
          cursor = update.cursor
        } catch {
          // Keep the cursor on failure so the next poll retries the same range.
        } finally {
          polling = false
        }
      }, POLL_INTERVAL_MS)
      return () => {
        stopped = true
        window.clearInterval(interval)
      }
    }),
    frameMetrics: fromCallback(() => startFrameMetrics()),
  },
})

export function useDefaultBoard(): BoardState {
  const loader = useActorRef(boardLoader)
  const snapshot = useSelector(loader, (state) => state)
  const { replicas, error } = snapshot.context
  if (snapshot.matches('ready') && replicas) return { kind: 'ready', replicas }
  if (snapshot.matches('failed')) return { kind: 'error', message: error }
  return { kind: 'loading' }
}

export type BoardSession = {
  board: LoadedBoard
  replicas: BoardReplicas
  /** Last save error; local changes are kept and retried. Null when saving works. */
  saveError: string | null
}

/** Live docs of an open board, saved to the core in the background. */
export function useBoardSession(replicas: BoardReplicas): BoardSession {
  const board = useSyncExternalStore(replicas.subscribe, replicas.snapshot)
  const saver = useActorRef(
    saveMachine.provide({
      actors: {
        flush: fromPromise(() => flush(replicas)),
        changes: fromCallback(({ sendBack }) => replicas.subscribe(() => sendBack({ type: 'CHANGED' }))),
      },
    }),
  )
  const saveError = useSelector(saver, (snapshot) => snapshot.context.error)
  return { board, replicas, saveError }
}
