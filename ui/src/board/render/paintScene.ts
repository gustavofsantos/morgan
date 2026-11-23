// The lower canvas, under the DOM components (#151): shapes and every connector (#156), at every zoom, and a preview of
// every component in view that is not mounted (all of them below the level-of-detail scale; the few
// still waiting for their root above it). Plain Canvas2D, batched into one path per style, so 2,000
// items cost a few ms (spike #138). Glyphs are never drawn: documents show skeleton bars.
import { COMPONENTS, componentOf, type CanvasPreview } from '../components/registry'
import type { ConnectorLayout } from '../connectors/layout'
import type { BoardNode, BoardShape, BoardText } from '../model'
import { drawConnectors } from './paintConnectors'
import { drawShapes } from './paintShapes'
import { drawTexts } from './paintText'
import type { Theme } from './theme'
import type { View } from './visibleNodes'

export type Point = { x: number; y: number }

export type SceneFrame = {
  view: View
  /** Canvas pixels per CSS pixel for this frame. */
  dpr: number
  nodes: readonly BoardNode[]
  /** Shapes (#155), drawn under everything else. */
  shapes: readonly BoardShape[]
  /** Text items (#157), over the shapes. */
  texts: readonly BoardText[]
  /** Every connector laid out for this frame, a drag in progress applied (connectors/layout.ts). */
  connectors: readonly ConnectorLayout[]
  /** Ids in the viewport (from the spatial index): edges with neither end in it are skipped. */
  inView: ReadonlySet<string>
  /** Components to draw as previews (in view, not mounted). */
  previews: ReadonlySet<string>
  selected: ReadonlySet<string>
  /** The selected connection, drawn in the accent colour with the edges of selected nodes. */
  selectedEdge: string | null
  /** The item being edited in place (a shape's text is drawn by its editor). */
  editing: string | null
  /** Where a gesture in progress shows an item (the scene's preview), if it moves it. */
  preview: (id: string) => { x: number; y: number; w: number; h: number } | undefined
  /** The connector a drag is drawing or changing, lit like a selected one. */
  dragging: string | null
  theme: Theme
}

const ORB = 82

/** The node as the gesture in progress shows it: dragged or resized. */
function placed(node: BoardNode, frame: SceneFrame): BoardNode {
  const box = frame.preview(node.id)
  return box ? { ...node, ...box } : node
}

function strokePath(ctx: CanvasRenderingContext2D, color: string, width: number) {
  ctx.lineWidth = width
  ctx.strokeStyle = color
  ctx.stroke()
}

type Style = { fill: string; stroke: string; radius: number; scale: number }

function drawBoxes(ctx: CanvasRenderingContext2D, boxes: readonly BoardNode[], style: Style) {
  if (boxes.length === 0) return
  ctx.beginPath()
  for (const node of boxes) ctx.roundRect(node.x, node.y, node.w, node.h, style.radius)
  ctx.fillStyle = style.fill
  ctx.fill()
  strokePath(ctx, style.stroke, 1 / style.scale)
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
function drawBars(ctx: CanvasRenderingContext2D, docs: readonly BoardNode[], frame: SceneFrame) {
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

function drawSelection(ctx: CanvasRenderingContext2D, chosen: readonly BoardNode[], frame: SceneFrame) {
  if (chosen.length === 0) return
  ctx.beginPath()
  for (const node of chosen) ctx.roundRect(node.x, node.y, node.w, node.h, 10)
  strokePath(ctx, frame.theme.accent, 2 / frame.view.scale)
}

/** Sorts the previews by their kind's canvas style (components/registry.ts), in drawing order, with the gesture in progress applied. */
function groups(frame: SceneFrame) {
  // Known kinds draw in registry order (docs under post-its under orbs), placeholders last.
  const styles = new Map<CanvasPreview, BoardNode[]>(COMPONENTS.map((spec) => [spec.canvas, []]))
  const chosen: BoardNode[] = []
  for (const original of frame.nodes) {
    const node = placed(original, frame)
    if (!frame.previews.has(node.id)) continue
    const style = componentOf(node.kind).canvas
    const group = styles.get(style)
    if (group) group.push(node)
    else styles.set(style, [node])
    if (frame.selected.has(node.id)) chosen.push(node)
  }
  return { styles, chosen }
}

/** One path per style: cards, then orbs, then the bars of the cards that have them. */
function drawPreviews(ctx: CanvasRenderingContext2D, styles: ReadonlyMap<CanvasPreview, readonly BoardNode[]>, frame: SceneFrame) {
  const { theme, view } = frame
  for (const [style, nodes] of styles) {
    if (nodes.length === 0) continue
    if (style.shape === 'card') drawBoxes(ctx, nodes, { fill: theme[style.fill], stroke: theme[style.stroke], radius: style.radius, scale: view.scale })
    else drawOrbs(ctx, nodes, theme)
  }
  for (const [style, nodes] of styles) if (style.shape === 'card' && style.bars) drawBars(ctx, nodes, frame)
}

/** Sets the world transform for a frame on a canvas whose size is already set, after clearing it. */
export function beginFrame(ctx: CanvasRenderingContext2D, view: View, dpr: number) {
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height)
  const s = view.scale * dpr
  ctx.setTransform(s, 0, 0, s, view.x * dpr, view.y * dpr)
}

/** Paints one frame of the lower canvas. */
export function paintScene(ctx: CanvasRenderingContext2D, frame: SceneFrame) {
  beginFrame(ctx, frame.view, frame.dpr)
  const { styles, chosen } = groups(frame)
  drawShapes(ctx, frame.shapes, frame)
  drawTexts(ctx, frame.texts, frame)
  drawConnectors(ctx, frame.connectors, { ...frame, scale: frame.view.scale })
  drawPreviews(ctx, styles, frame)
  drawSelection(ctx, chosen, frame)
}
