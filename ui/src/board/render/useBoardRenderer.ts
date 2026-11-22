// The React side of the renderer: one visible-set store and one canvas per open board. `mount` is
// called with the board element when it binds (see `useElementBinding`), and returns the cleanup.
import { useMemo, useSyncExternalStore } from 'react'
import { createBoardRenderer, type RendererDeps } from './boardRenderer'

export function useBoardRenderer({ actor, selection, board }: Omit<RendererDeps, 'visible'>) {
  const renderer = useMemo(() => createBoardRenderer({ actor, selection, board }), [actor, selection, board])
  const visible = useSyncExternalStore(renderer.visible.subscribe, renderer.visible.getSnapshot)
  return { visible, mount: renderer.mount }
}
