// The board's click, double-click and context-menu handlers. A component under the pointer is found
// through `nodeIdAt`, so they work on mounted components and on canvas previews (zoomed out) alike.
import type { MouseEvent as ReactMouseEvent } from 'react'
import type { ActorRefFrom } from 'xstate'
import { applyCommand, boardState } from './commands'
import { doubleClickAction } from './commandRules'
import { contentTitle } from './content'
import type { contextMenuMachine } from './contextMenu'
import type { focusMachine } from './focus'
import type { Machines } from './gestures'
import { nodeIdAt } from './render/hit'
import { draftForTarget } from './threads'
import { screenToWorld } from './viewport'

export type MouseDeps = {
  machines: Machines
  focus: ActorRefFrom<typeof focusMachine>
  menu: ActorRefFrom<typeof contextMenuMachine>
  openFocus: (id: string, animate?: boolean) => void
}

/** The node under a mouse event on the board, mounted or drawn. */
function nodeUnder(event: ReactMouseEvent, machines: Machines) {
  if (!(event.target instanceof Element) || event.target.closest('[data-board-chrome]')) return undefined
  const rect = event.currentTarget.getBoundingClientRect()
  const point = screenToWorld(machines.actor.getSnapshot().context.view, event.clientX - rect.left, event.clientY - rect.top)
  const id = nodeIdAt(event.target, point, machines.board)
  return id ? machines.board.view.getSnapshot().node(id) : undefined
}

export function boardMouseHandlers({ machines, focus, menu, openFocus }: MouseDeps) {
  const { actor, board } = machines
  return {
    /** With the comment tool, a click on a document opens it with a comment drafted at the target. */
    onClickCapture(event: ReactMouseEvent) {
      if (actor.getSnapshot().context.tool !== 'comment' || !(event.target instanceof Element)) return
      const node = nodeUnder(event, machines)
      if (!node || node.kind !== 'doc') return
      const title = contentTitle(board.replicas.snapshot().contents.get(node.contentId)) || 'Untitled'
      const comment = draftForTarget(node.contentId, title, event.target)
      event.preventDefault()
      event.stopPropagation()
      actor.send({ type: 'SELECT_TOOL', tool: 'pointer' })
      focus.send({ type: 'OPEN', id: node.id, comment, animate: event.detail > 0 })
    },
    onDoubleClick(event: ReactMouseEvent) {
      if (!(event.target instanceof Element)) return
      const action = doubleClickAction(
        {
          onChrome: !!event.target.closest('[data-board-chrome], [data-resize-handle]'),
          nodeId: nodeUnder(event, machines)?.id,
          onDocHeader: !!event.target.closest('.node--doc .node__header'),
        },
        boardState(machines),
      )
      if (action?.type === 'OPEN_FOCUS') openFocus(action.id, true)
      else if (action) applyCommand(action, machines)
    },
    onContextMenu(event: ReactMouseEvent) {
      if (!(event.target instanceof Element)) return
      event.preventDefault() // never the webview's own menu on the board
      const found = nodeUnder(event, machines)
      if (!found || actor.getSnapshot().context.tool !== 'pointer') return
      // The context-menu key reports no pointer position: open at the node instead.
      const rect = event.target.closest('[data-node-id]')?.getBoundingClientRect()
      const keyboard = event.clientX === 0 && event.clientY === 0 && rect
      menu.send({ type: 'OPEN', x: keyboard ? rect.left + 16 : event.clientX, y: keyboard ? rect.top + 16 : event.clientY, target: { nodeId: found.id, kind: found.kind, mode: found.mode } })
    },
  }
}
