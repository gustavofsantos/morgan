import { invoke, isTauri } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'
import { A, automergeReady } from './automerge'
import type { BoardDoc, ContentDoc } from './model'

type BoardSnapshot = { boardId: string; board: string; contents: Record<string, string> }

export type LoadedBoard = {
  id: string
  doc: A.Doc<BoardDoc>
  contents: ReadonlyMap<string, A.Doc<ContentDoc>>
}

export type BoardState =
  | { kind: 'loading' }
  | { kind: 'ready'; board: LoadedBoard }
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
    loadDefaultBoard()
      .then((board) => !cancelled && setState({ kind: 'ready', board }))
      .catch((error: unknown) => !cancelled && setState({ kind: 'error', message: String(error) }))
    return () => {
      cancelled = true
    }
  }, [])
  return state
}
