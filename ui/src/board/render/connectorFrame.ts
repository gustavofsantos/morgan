// The renderer's connector inputs for one frame (#156): every connector laid out (a gesture's
// preview and the drag in progress applied), and the chrome the upper canvas draws for them.
import type { ActorRefFrom } from 'xstate'
import type { connectionsMachine } from '../connections'
import { connectorChrome } from '../connectors/chrome'
import { draggedId, frameLayouts, itemBoxes, type ConnectorLayout } from '../connectors/layout'
import type { OpenBoard } from '../openBoard'
import type { selectionMachine } from '../selection'
import type { viewportMachine } from '../viewport'
import type { ConnectorChrome } from './paintConnectorChrome'
import type { PointerState } from './pointer'

type Deps = {
  actor: ActorRefFrom<typeof viewportMachine>
  selection: ActorRefFrom<typeof selectionMachine>
  connections: ActorRefFrom<typeof connectionsMachine>
  board: OpenBoard
}

/** The lower canvas's connectors, and the one a drag lights. */
export function sceneConnectors(deps: Deps): { connectors: ConnectorLayout[]; dragging: string | null } {
  const { drag } = deps.connections.getSnapshot().context
  const preview = (id: string) => deps.board.scene.preview.get(id)
  return { connectors: frameLayouts(deps.board.view.getSnapshot(), { preview, drag }), dragging: draggedId(drag) }
}

/** The connector grips and anchor dots for this frame (connectors/chrome.ts). */
export function chromeConnectors(deps: Deps, pointer: PointerState): ConnectorChrome {
  const boardView = deps.board.view.getSnapshot()
  const { selectedId, drag } = deps.connections.getSnapshot().context
  const preview = (id: string) => deps.board.scene.preview.get(id)
  return connectorChrome({
    tool: deps.actor.getSnapshot().context.tool, drag, selectedId, layouts: frameLayouts(boardView, { preview, drag }),
    hoverItem: pointer.hoverItem(), boxOf: itemBoxes(boardView, preview), busy: !deps.selection.getSnapshot().matches('idle'),
  })
}
