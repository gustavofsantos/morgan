import { invoke, isTauri } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useEffect, useState } from 'react'
import { A, automergeReady } from './automerge'
import type { BoardDoc, ContentDoc } from './model'
import { ReplicaWriter } from './replicaWriter'

type BoardSnapshot = { boardId: string; board: string; contents: Record<string, string> }

export type LoadedBoard = {
  id: string
  doc: A.Doc<BoardDoc>
  contents: ReadonlyMap<string, A.Doc<ContentDoc>>
}

export type BoardState =
  | { kind: 'loading' }
  | { kind: 'ready'; board: LoadedBoard; writer: ReplicaWriter; saveError: string | null }
  | { kind: 'error'; message: string }

const fromBase64 = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0))

async function loadDefaultBoard(): Promise<LoadedBoard> {
  const [snapshot] = await Promise.all([invoke<BoardSnapshot>('open_default_board'), automergeReady])
  const contents = new Map<string, A.Doc<ContentDoc>>()
  for (const [id, bytes] of Object.entries(snapshot.contents)) contents.set(id, A.load<ContentDoc>(fromBase64(bytes)))
  return { id: snapshot.boardId, doc: A.load<BoardDoc>(fromBase64(snapshot.board)), contents }
}

export function useDefaultBoard(): BoardState {
  const [state, setState] = useState<BoardState>(() =>
    isTauri()
      ? { kind: 'loading' }
      : { kind: 'error', message: 'Running in a plain browser: start the app with `pnpm dev` from the repo root.' },
  )
  useEffect(() => {
    if (!isTauri()) return
    let cancelled = false
    let unlisten: (() => void) | undefined
    loadDefaultBoard()
      .then((board) => {
        if (cancelled) return
        const writer = new ReplicaWriter(
          board,
          (changes) => invoke('save_changes', { changes }),
          (updated, saveError) => !cancelled && setState({ kind: 'ready', board: updated, writer, saveError }),
        )
        setState({ kind: 'ready', board, writer, saveError: null })
        let finishing = false
        void getCurrentWindow().onCloseRequested(async (event) => {
          event.preventDefault()
          if (finishing) return
          finishing = true
          try {
            if (await writer.finish()) {
              await getCurrentWindow().destroy()
            }
          } finally {
            finishing = false
          }
        }).then((stop) => {
          if (cancelled) stop()
          else unlisten = stop
        })
      })
      .catch((error: unknown) => !cancelled && setState({ kind: 'error', message: String(error) }))
    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [])
  return state
}
