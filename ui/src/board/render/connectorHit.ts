// What a press finds of connectors (#156): a line (within a few screen pixels), a selected
// connector's grips (its two ends and an elbow's middle segment), and the anchor dots an item shows
// while the pointer is near it (four, just outside its sides, so they never sit on a resize handle).
import { SIDES, type Point, type Side } from '../connectors/spec'
import { sidePoint, type Box } from '../connectors/ends'
import { itemBoxes, layoutAll, type ConnectorLayout } from '../connectors/layout'
import { nearestOn } from '../connectors/route'
import type { OpenBoard } from '../openBoard'

/** Screen pixels around a line that still count as on it. */
const LINE_REACH = 6
/** Screen pixels around a grip or an anchor dot that still grab it. */
export const GRIP_REACH = 8
/** Screen pixels between an item's side and its anchor dot. */
export const DOT_OFFSET = 14

export type ConnectorPart = 'from' | 'to' | 'bend'

const SIDE_OUT: Record<Side, Point> = { top: { x: 0, y: -1 }, right: { x: 1, y: 0 }, bottom: { x: 0, y: 1 }, left: { x: -1, y: 0 } }

const near = (a: Point, b: Point, reach: number) => Math.hypot(a.x - b.x, a.y - b.y) <= reach

/** The board's connectors laid out against their items' current boxes. */
export function boardLayouts(board: OpenBoard): ConnectorLayout[] {
  const view = board.view.getSnapshot()
  return layoutAll(view.edges, itemBoxes(view))
}

/** The connector whose line passes within a few screen pixels of the world point, nearest first. */
export function lineAt(layouts: readonly ConnectorLayout[], point: Point, scale: number): ConnectorLayout | undefined {
  let best: { layout: ConnectorLayout; distance: number } | undefined
  for (const layout of layouts) {
    const { distance } = nearestOn(layout.line, point)
    if (distance * scale <= LINE_REACH && (!best || distance < best.distance)) best = { layout, distance }
  }
  return best?.layout
}

/** World pixels a label covers around its point, roughly: the elbow grip keeps clear of it. */
const LABEL_CLEARANCE = 28

/** Where an elbow's grip is drawn: the middle of its movable segment, or a quarter along it when a label sits there. */
export function bendGrip(layout: ConnectorLayout): Point | null {
  if (layout.route.kind !== 'line' || !layout.route.middle) return null
  const { index } = layout.route.middle
  const a = layout.route.points[index]
  const b = layout.route.points[index + 1]
  const middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
  const covered = layout.connection.label !== '' && near(middle, layout.label, LABEL_CLEARANCE)
  return covered ? { x: a.x + (b.x - a.x) / 4, y: a.y + (b.y - a.y) / 4 } : middle
}

/** A grip of the selected connector under the world point. */
export function gripAt(layout: ConnectorLayout, point: Point, scale: number): ConnectorPart | undefined {
  const reach = GRIP_REACH / scale
  if (near(layout.ends.to.point, point, reach)) return 'to'
  if (near(layout.ends.from.point, point, reach)) return 'from'
  const bend = bendGrip(layout)
  return bend && near(bend, point, reach) ? 'bend' : undefined
}

/** Where an item's anchor dot for a side is drawn, at this zoom. */
export function dotPoint(box: Box, side: Side, scale: number): Point {
  const middle = sidePoint(box, side)
  const out = SIDE_OUT[side]
  return { x: middle.x + (out.x * DOT_OFFSET) / scale, y: middle.y + (out.y * DOT_OFFSET) / scale }
}

/** The item whose anchor dots show: the topmost one whose box, grown by the dots' reach, holds the point. */
export function hoveredItem(board: OpenBoard, point: Point, scale: number): { id: string; box: Box } | undefined {
  const reach = (DOT_OFFSET + GRIP_REACH) / scale
  const view = board.view.getSnapshot()
  let top: { id: string; box: Box; z: string } | undefined
  for (const id of board.scene.query.queryRect({ x: point.x - reach, y: point.y - reach, w: reach * 2, h: reach * 2 })) {
    const item = view.item(id)
    if (!item || (top && item.z <= top.z)) continue
    const inside = point.x >= item.x - reach && point.x <= item.x + item.w + reach && point.y >= item.y - reach && point.y <= item.y + item.h + reach
    if (inside) top = { id, box: { x: item.x, y: item.y, w: item.w, h: item.h }, z: item.z }
  }
  return top && { id: top.id, box: top.box }
}

/** The anchor dot of the hovered item under the world point. */
export function anchorAt(board: OpenBoard, point: Point, scale: number): { id: string; side: Side } | undefined {
  const item = hoveredItem(board, point, scale)
  if (!item) return undefined
  const side = SIDES.find((candidate) => near(dotPoint(item.box, candidate, scale), point, GRIP_REACH / scale))
  return side && { id: item.id, side }
}
