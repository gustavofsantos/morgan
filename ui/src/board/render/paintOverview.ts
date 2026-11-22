// Draws the board zoomed out (below the level-of-detail scale): every component as a canvas preview and
// every connection as a line, in one pass. Plain Canvas2D, batched into one path per style, so 2,000
// items cost a few ms (spike #138). Glyphs are never drawn here: at this zoom they would be a few pixels
// tall, so documents show skeleton bars instead.
import { connectionGeometry } from '../connections'
import type { BoardConnection, BoardNode } from '../model'
import type { Theme } from './theme'
import type { View } from './visibleNodes'

export type Offset = { x: number; y: number }

export type OverviewFrame = {
  view: View
  /** Canvas pixels per CSS pixel for this frame. */
  dpr: number
  nodes: readonly BoardNode[]
  edges: readonly BoardConnection[]
  /** Ids in the viewport (from the spatial index); everything else is skipped. */
  inView: ReadonlySet<string>
  selected: ReadonlySet<string>
  /** The selection's offset while it is being dragged. */
  drag: Offset | null
  theme: Theme
}

const ORB = 82

function placed(node: BoardNode, frame: OverviewFrame): BoardNode {
  if (!frame.drag || !frame.selected.has(node.id)) return node
  return { ...node, x: node.x + frame.drag.x, y: node.y + frame.drag.y }
}

function drawEdges(ctx: CanvasRenderingContext2D, frame: OverviewFrame, byId: ReadonlyMap<string, BoardNode>) {
  ctx.beginPath()
  for (const edge of frame.edges) {
    if (!frame.inView.has(edge.from) && !frame.inView.has(edge.to)) continue
    const from = byId.get(edge.from)
    const to = byId.get(edge.to)
    if (!from || !to) continue
    const { start, end } = connectionGeometry(from, to)
    ctx.moveTo(start.x, start.y)
    ctx.lineTo(end.x, end.y)
  }
  ctx.lineWidth = Math.max(1.5, 1 / frame.view.scale)
  ctx.strokeStyle = frame.theme.connector
  ctx.stroke()
}

type Style = { fill: string; stroke: string; radius: number; scale: number }

function drawBoxes(ctx: CanvasRenderingContext2D, boxes: readonly BoardNode[], style: Style) {
  if (boxes.length === 0) return
  ctx.beginPath()
  for (const node of boxes) ctx.roundRect(node.x, node.y, node.w, node.h, style.radius)
  ctx.fillStyle = style.fill
  ctx.fill()
  ctx.lineWidth = 1 / style.scale
  ctx.strokeStyle = style.stroke
  ctx.stroke()
}

function drawOrbs(ctx: CanvasRenderingContext2D, orbs: readonly BoardNode[], theme: Theme) {
  if (orbs.length === 0) return
  ctx.beginPath()
  for (const node of orbs) {
    ctx.moveTo(node.x + node.w / 2 + ORB / 2, node.y + ORB / 2)
    ctx.arc(node.x + node.w / 2, node.y + ORB / 2, ORB / 2, 0, Math.PI * 2)
  }
  ctx.fillStyle = theme.accent
  ctx.fill()
}

/** Title and first lines of a document as bars, only when they are tall enough to read as shapes. */
function drawBars(ctx: CanvasRenderingContext2D, docs: readonly BoardNode[], frame: OverviewFrame) {
  if (frame.view.scale < 0.15 || docs.length === 0) return
  ctx.beginPath()
  for (const node of docs) {
    ctx.rect(node.x + 16, node.y + 16, Math.min(160, node.w - 32), 10)
    for (let line = 0; line < 3 && 44 + line * 20 < node.h - 16; line++) {
      ctx.rect(node.x + 16, node.y + 44 + line * 20, (node.w - 32) * (line === 2 ? 0.55 : 0.85), 8)
    }
  }
  ctx.fillStyle = frame.theme.line
  ctx.fill()
}

function drawSelection(ctx: CanvasRenderingContext2D, chosen: readonly BoardNode[], frame: OverviewFrame) {
  if (chosen.length === 0) return
  ctx.beginPath()
  for (const node of chosen) ctx.roundRect(node.x, node.y, node.w, node.h, 10)
  ctx.lineWidth = 2 / frame.view.scale
  ctx.strokeStyle = frame.theme.accent
  ctx.stroke()
}

/** Sorts the nodes in view by kind, in drawing order, with the drag offset applied. */
function groups(frame: OverviewFrame) {
  const out = { docs: [] as BoardNode[], postits: [] as BoardNode[], orbs: [] as BoardNode[], chosen: [] as BoardNode[] }
  const byId = new Map<string, BoardNode>()
  for (const original of frame.nodes) {
    const node = placed(original, frame)
    byId.set(node.id, node)
    if (!frame.inView.has(node.id)) continue
    if (node.kind === 'session') out.orbs.push(node)
    else if (node.kind === 'postit') out.postits.push(node)
    else out.docs.push(node)
    if (frame.selected.has(node.id)) out.chosen.push(node)
  }
  return { ...out, byId }
}

/** Paints one overview frame on a canvas whose size is already set. */
export function paintOverview(ctx: CanvasRenderingContext2D, frame: OverviewFrame) {
  const { view, dpr, theme } = frame
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  const s = view.scale * dpr
  ctx.setTransform(s, 0, 0, s, view.x * dpr, view.y * dpr)
  const { docs, postits, orbs, chosen, byId } = groups(frame)
  drawEdges(ctx, frame, byId)
  drawBoxes(ctx, docs, { fill: theme.nodeBg, stroke: theme.nodeBorder, radius: 10, scale: view.scale })
  drawBoxes(ctx, postits, { fill: theme.postitBg, stroke: theme.postitBorder, radius: 4, scale: view.scale })
  drawOrbs(ctx, orbs, theme)
  drawBars(ctx, docs, frame)
  drawSelection(ctx, chosen, frame)
}

/** Clears the canvas (the board is zoomed in; the DOM draws it). */
export function clearCanvas(ctx: CanvasRenderingContext2D) {
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
}
