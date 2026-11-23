// Connectors on the lower canvas (#156): each route stroked in its style, then its arrowheads. Lines
// that share a style go into one path, so the stress board's 600 connectors stay a few draw calls.
// A selected connector, one touching a selected item, and one being drawn show in the accent colour.
import type { ConnectorLayout } from '../connectors/layout'
import { arrivalAngle } from '../connectors/route'
import type { Arrowhead, Point } from '../connectors/spec'
import type { Dash } from '../shapePalette'
import type { Theme } from './theme'

export type ConnectorFrame = {
  scale: number
  theme: Theme
  /** Ids in the viewport: a connector with no end among them and no free end is skipped. */
  inView: ReadonlySet<string>
  selected: ReadonlySet<string>
  selectedEdge: string | null
  /** A connector being drawn or dragged, lit like a selected one. */
  dragging: string | null
}

const DASHES: Record<Dash, (width: number) => number[]> = {
  solid: () => [],
  dashed: (width) => [width * 4, width * 3],
  dotted: (width) => [width, width * 2],
}

type Ink = { color: string; width: number; dash: Dash; opacity: number }

function shown(layout: ConnectorLayout, frame: ConnectorFrame): boolean {
  const { from, to } = layout.connection
  return from === null || to === null || frame.inView.has(from) || frame.inView.has(to) || layout.connection.id === frame.dragging
}

function lit(layout: ConnectorLayout, frame: ConnectorFrame): boolean {
  const { id, from, to } = layout.connection
  return id === frame.selectedEdge || id === frame.dragging || (from !== null && frame.selected.has(from)) || (to !== null && frame.selected.has(to))
}

function inkOf(layout: ConnectorLayout, frame: ConnectorFrame): Ink {
  const { style } = layout.connection
  const base = style.stroke ? frame.theme.palette[style.stroke].stroke : frame.theme.connector
  // Thin lines stay a screen pixel wide when zoomed out.
  const width = Math.max(style.strokeWidth, 1 / frame.scale)
  return { color: lit(layout, frame) ? frame.theme.accent : base, width, dash: style.dash, opacity: style.opacity }
}

function trace(ctx: CanvasRenderingContext2D, layout: ConnectorLayout) {
  const { route } = layout
  const [first, ...rest] = route.points
  ctx.moveTo(first.x, first.y)
  if (route.kind === 'curve') {
    const [c1, c2, end] = rest
    ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, end.x, end.y)
    return
  }
  for (const point of rest) ctx.lineTo(point.x, point.y)
}

/** One arrowhead at `tip`, pointing along `angle`, sized for the line's width. */
export function traceHead(ctx: CanvasRenderingContext2D, head: Arrowhead, at: { tip: Point; angle: number; width: number }): 'fill' | 'stroke' | null {
  if (head === 'none') return null
  const size = 6 + at.width * 2.5
  const { tip, angle } = at
  const point = (back: number, side: number) => ({
    x: tip.x - Math.cos(angle) * back - Math.sin(angle) * side,
    y: tip.y - Math.sin(angle) * back + Math.cos(angle) * side,
  })
  const path = (points: Point[], close: boolean) => {
    ctx.moveTo(points[0].x, points[0].y)
    for (const p of points.slice(1)) ctx.lineTo(p.x, p.y)
    if (close) ctx.closePath()
  }
  switch (head) {
    case 'arrow':
      path([point(size, -size * 0.55), tip, point(size, size * 0.55)], false)
      return 'stroke'
    case 'triangle':
      path([tip, point(size, -size * 0.5), point(size, size * 0.5)], true)
      return 'fill'
    case 'dot': {
      const center = point(size * 0.35, 0)
      ctx.moveTo(center.x + size * 0.35, center.y)
      ctx.arc(center.x, center.y, size * 0.35, 0, Math.PI * 2)
      return 'fill'
    }
    case 'diamond':
      path([tip, point(size * 0.6, -size * 0.4), point(size * 1.2, 0), point(size * 0.6, size * 0.4)], true)
      return 'fill'
  }
}

function drawHeads(ctx: CanvasRenderingContext2D, layout: ConnectorLayout, ink: Ink) {
  const { arrows } = layout.connection
  const reversed = layout.line.toReversed()
  const heads: [Arrowhead, Point, number][] = [
    [arrows.to, layout.line[layout.line.length - 1], arrivalAngle(layout.line)],
    [arrows.from, layout.line[0], arrivalAngle(reversed)],
  ]
  for (const [head, tip, angle] of heads) {
    ctx.beginPath()
    const paint = traceHead(ctx, head, { tip, angle, width: ink.width })
    if (paint === 'fill') ctx.fill()
    if (paint === 'stroke') ctx.stroke()
  }
}

function inkKey(ink: Ink) {
  return `${ink.color}|${ink.width}|${ink.dash}|${ink.opacity}`
}

function strokeGroup(ctx: CanvasRenderingContext2D, ink: Ink, layouts: readonly ConnectorLayout[]) {
  ctx.globalAlpha = ink.opacity
  ctx.strokeStyle = ink.color
  ctx.fillStyle = ink.color
  ctx.lineWidth = ink.width
  ctx.lineCap = ink.dash === 'dotted' ? 'round' : 'butt'
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.setLineDash(DASHES[ink.dash](ink.width))
  for (const layout of layouts) trace(ctx, layout)
  ctx.stroke()
  ctx.setLineDash([])
  for (const layout of layouts) drawHeads(ctx, layout, ink)
}

/** Draws the connectors in view, grouped by how they are inked. The world transform is already set. */
export function drawConnectors(ctx: CanvasRenderingContext2D, layouts: readonly ConnectorLayout[], frame: ConnectorFrame) {
  const groups = new Map<string, { ink: Ink; layouts: ConnectorLayout[] }>()
  for (const layout of layouts) {
    if (!shown(layout, frame)) continue
    const ink = inkOf(layout, frame)
    const key = inkKey(ink)
    const group = groups.get(key)
    if (group) group.layouts.push(layout)
    else groups.set(key, { ink, layouts: [layout] })
  }
  for (const { ink, layouts: group } of groups.values()) strokeGroup(ctx, ink, group)
  ctx.globalAlpha = 1
}
