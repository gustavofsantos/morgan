// The upper canvas, above the DOM components (#151): what follows the pointer. The selection's frame
// and transform handles (#152), the marquee, the placement preview (the node a click would create) and
// the connection under the pointer, and connector grips and anchor dots (#156). Redrawn on pointer moves without touching the lower canvas.
import type { SelectionFrame } from '../interaction/handles'
import { CORNERS, HANDLE_SIZE, handlePoint } from '../interaction/transform'
import { NODE_SIZES } from '../model'
import { shapeSpec } from '../shapes'
import { drawConnectorChrome, type ConnectorChrome } from './paintConnectorChrome'
import { beginFrame, type Point } from './paintScene'
import type { Theme } from './theme'
import type { View } from './visibleNodes'
import type { CreationKind } from '../viewport'

export type ChromeFrame = {
  view: View
  dpr: number
  theme: Theme
  /** The marquee, in world coordinates. */
  marquee: { x: number; y: number; w: number; h: number } | null
  /** Where a click would place a node of this kind, in board pixels. */
  ghost: { kind: CreationKind; at: Point } | null
  /** The connection under the pointer, as its world polyline. */
  hoverEdge: readonly Point[] | null
  /** The selected connector's grips and the anchor dots in view (#156). */
  connector: ConnectorChrome
  /** The box around the selection, with handles for one resizable item. */
  selection: SelectionFrame | null
  /** The shape the Shape tool would place, or is drawing (#155), in world coordinates. */
  outline: { shape: string; box: { x: number; y: number; w: number; h: number } } | null
}

function drawSelection(ctx: CanvasRenderingContext2D, frame: ChromeFrame) {
  const { selection, view, theme } = frame
  if (!selection) return
  const { box } = selection
  ctx.lineWidth = 1 / view.scale
  ctx.strokeStyle = theme.accent
  ctx.strokeRect(box.x, box.y, box.w, box.h)
  if (!selection.handles) return
  const size = HANDLE_SIZE / view.scale
  ctx.fillStyle = theme.nodeBg
  for (const handle of CORNERS) {
    const at = handlePoint(box, handle)
    ctx.fillRect(at.x - size / 2, at.y - size / 2, size, size)
    ctx.strokeRect(at.x - size / 2, at.y - size / 2, size, size)
  }
}

function drawMarquee(ctx: CanvasRenderingContext2D, frame: ChromeFrame) {
  const { marquee, view, theme } = frame
  if (!marquee) return
  ctx.globalAlpha = 0.1
  ctx.fillStyle = theme.accent
  ctx.fillRect(marquee.x, marquee.y, marquee.w, marquee.h)
  ctx.globalAlpha = 1
  ctx.lineWidth = 1 / view.scale
  ctx.strokeStyle = theme.accent
  ctx.strokeRect(marquee.x, marquee.y, marquee.w, marquee.h)
}

function drawHoverEdge(ctx: CanvasRenderingContext2D, frame: ChromeFrame) {
  const { hoverEdge, view, theme } = frame
  if (!hoverEdge) return
  ctx.beginPath()
  ctx.moveTo(hoverEdge[0].x, hoverEdge[0].y)
  for (const point of hoverEdge.slice(1)) ctx.lineTo(point.x, point.y)
  ctx.lineWidth = Math.max(1.5, 1 / view.scale)
  ctx.strokeStyle = theme.accent
  ctx.stroke()
}

/** The Shape tool's outline: a dashed accent line round a faint tint of the shape's own outline. */
function drawOutline(ctx: CanvasRenderingContext2D, frame: ChromeFrame) {
  const { outline, view, theme } = frame
  if (!outline) return
  ctx.beginPath()
  shapeSpec(outline.shape).trace(ctx, outline.box)
  ctx.globalAlpha = 0.06
  ctx.fillStyle = theme.accent
  ctx.fill()
  ctx.globalAlpha = 0.85
  ctx.setLineDash([6 / view.scale, 4 / view.scale])
  ctx.lineWidth = 1.5 / view.scale
  ctx.strokeStyle = theme.accent
  ctx.stroke()
  ctx.setLineDash([])
  ctx.globalAlpha = 1
}

/** The placement preview, in screen space so its dash stays crisp at any zoom. */
function drawGhost(ctx: CanvasRenderingContext2D, frame: ChromeFrame) {
  const { ghost, view, theme, dpr } = frame
  if (!ghost) return
  const { w, h } = NODE_SIZES[ghost.kind].minimized
  const postit = ghost.kind === 'postit'
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.beginPath()
  ctx.roundRect(ghost.at.x, ghost.at.y, w * view.scale, h * view.scale, postit ? 4 : 10)
  ctx.globalAlpha = postit ? 0.7 : 0.06
  ctx.fillStyle = postit ? theme.postitBg : theme.accent
  ctx.fill()
  ctx.globalAlpha = 0.85
  ctx.setLineDash([6, 4])
  ctx.lineWidth = 1.5
  ctx.strokeStyle = postit ? theme.postitBorder : theme.accent
  ctx.stroke()
  ctx.setLineDash([])
  ctx.globalAlpha = 1
}

export function paintChrome(ctx: CanvasRenderingContext2D, frame: ChromeFrame) {
  beginFrame(ctx, frame.view, frame.dpr)
  drawSelection(ctx, frame)
  drawMarquee(ctx, frame)
  drawHoverEdge(ctx, frame)
  drawConnectorChrome(ctx, frame.connector, { scale: frame.view.scale, theme: frame.theme })
  drawOutline(ctx, frame)
  drawGhost(ctx, frame)
}
