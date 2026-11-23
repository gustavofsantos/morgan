// One renderer per open board. `mount` is called with the board element when it binds (see
// `useElementBinding`), and returns the cleanup.
import { useMemo } from 'react'
import { createBoardRenderer, type RendererDeps } from './boardRenderer'

export function useBoardRenderer({ actor, selection, connections, board }: RendererDeps) {
  return useMemo(() => createBoardRenderer({ actor, selection, connections, board }), [actor, selection, connections, board])
}
