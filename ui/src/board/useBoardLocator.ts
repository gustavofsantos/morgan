// How the board centres its view on a node: for the focus panel's links and for the Changes tab
// (through `LocatorContext`), which also flashes the node once.
import { useCallback, useMemo } from 'react'
import type { ActorRefFrom } from 'xstate'
import type { focusMachine } from './focus'
import type { BoardLocator } from './locate'
import type { OpenBoard } from './openBoard'
import type { viewportMachine } from './viewport'

type Box = { x: number; y: number; w: number; h: number }

export function useBoardLocator({ board, actor, focus }: { board: OpenBoard; actor: ActorRefFrom<typeof viewportMachine>; focus: ActorRefFrom<typeof focusMachine> }) {
  const boardId = board.id
  const locate = useCallback((node: Box) => {
    const boardElement = document.querySelector<HTMLElement>('.board')
    const view = actor.getSnapshot().context.view
    actor.send({ type: 'SET_VIEW', view: { ...view, x: (boardElement?.clientWidth ?? 0) / 2 - (node.x + node.w / 2) * view.scale, y: (boardElement?.clientHeight ?? 0) / 2 - (node.y + node.h / 2) * view.scale } })
    if (focus.getSnapshot().context.fullscreen) focus.send({ type: 'FULLSCREEN' })
  }, [actor, focus])
  // The Changes tab asks the board to show a node: centre the view on it and flash it once.
  const locator = useMemo<BoardLocator>(() => ({
    boardId,
    locate: (nodeId: string) => {
      const node = board.view.getSnapshot().node(nodeId)
      if (!node) return
      locate(node)
      const element = document.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(nodeId)}"]`)
      element?.setAttribute('data-located', '')
      window.setTimeout(() => element?.removeAttribute('data-located'), 1600)
    },
  }), [boardId, board, locate])
  return { locate, locator }
}
