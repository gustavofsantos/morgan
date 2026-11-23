// The renderer's two canvases for one frame (#151): the lower one (shapes, connectors, previews of
// components not mounted) and the upper one (selection, marquee, tool previews, connector chrome).
import type { ActorRefFrom } from 'xstate'
import type { connectionsMachine } from '../connections'
import { selectionFacts, selectionFrame } from '../interaction/handles'
import type { OpenBoard } from '../openBoard'
import type { selectionMachine } from '../selection'
import type { viewportMachine } from '../viewport'
import type { CanvasLayer } from './canvasLayer'
import { chromeConnectors, sceneConnectors } from './connectorFrame'
import type { Overlay } from './overlay'
import { paintChrome } from './paintChrome'
import { paintScene } from './paintScene'
import type { PointerState } from './pointer'
import { readTheme } from './theme'
import { toolPreview } from './toolPreview'
import type { View } from './visibleNodes'

export type LayerDeps = {
  actor: ActorRefFrom<typeof viewportMachine>
  selection: ActorRefFrom<typeof selectionMachine>
  connections: ActorRefFrom<typeof connectionsMachine>
  board: OpenBoard
}

/** The viewport in world units, for culling. */
function worldRect(view: View, host: HTMLElement) {
  return { x: -view.x / view.scale, y: -view.y / view.scale, w: host.clientWidth / view.scale, h: host.clientHeight / view.scale }
}

function previewsOf(inView: ReadonlySet<string>, overlay: Overlay): Set<string> {
  const mounted = overlay.mounted()
  const previews = new Set<string>()
  for (const id of inView) if (!mounted.has(id)) previews.add(id)
  return previews
}

export function paintLower(layer: CanvasLayer, deps: LayerDeps, at: { host: HTMLElement; overlay: Overlay; dpr: number }) {
  if (!layer.fit(at.dpr)) return
  const view = deps.actor.getSnapshot().context.view
  const { nodes, shapes, texts } = deps.board.view.getSnapshot()
  const inView = new Set(deps.board.scene.query.queryRect(worldRect(view, at.host)))
  const selection = deps.selection.getSnapshot()
  const { marquee, ids, editingId } = selection.context
  const { selectedId } = deps.connections.getSnapshot().context
  paintScene(layer.ctx, {
    view, dpr: at.dpr, nodes, shapes, texts, ...sceneConnectors(deps), inView, previews: previewsOf(inView, at.overlay),
    selected: new Set(marquee?.ids ?? ids), editing: editingId, selectedEdge: selectedId, preview: (id) => deps.board.scene.preview.get(id), theme: readTheme(at.host),
  })
}

export function paintUpper(layer: CanvasLayer, deps: LayerDeps, at: { host: HTMLElement; pointer: PointerState; dpr: number }) {
  if (!layer.fit(at.dpr)) return
  const facts = deps.actor.getSnapshot().context
  const { view, tool } = facts
  const { ghost, outline } = toolPreview(facts, at.pointer.hover())
  const marquee = deps.selection.getSnapshot().context.marquee?.bounds ?? null
  const hoverEdge = tool === 'pointer' ? at.pointer.hoverEdge() : null
  const selection = selectionFrame(deps.board.view.getSnapshot(), selectionFacts(deps.actor, deps.selection, deps.board))
  paintChrome(layer.ctx, { view, dpr: at.dpr, theme: readTheme(at.host), marquee, ghost, hoverEdge, selection, outline, connector: chromeConnectors(deps, at.pointer) })
}
