// Turning presses and pointer points into connector ends (#156). A press is a grab (what the drag
// will change); a point becomes an end: an anchor dot binds to that side, a point over an item binds
// to its nearest side, empty canvas leaves a free end. Pure apart from reading the board.
import type { EndName } from '../connections'
import type { OpenBoard } from '../openBoard'
import { anchorAt, boardLayouts } from '../render/connectorHit'
import { nodeAtPoint, type Hit } from '../render/hit'
import type { Tool } from '../viewport'
import { nearestSide } from './ends'
import { nearestOn } from './route'
import { isBound, type ConnectorEnd, type Point } from './spec'

export type Grab =
  /** A new connector; `exclude` is the item it starts on (it cannot end there too). */
  | { kind: 'new'; from: ConnectorEnd; exclude: string | null }
  | { kind: 'end'; id: string; which: EndName; end: ConnectorEnd; exclude: string | null }
  | { kind: 'bend'; id: string; bend: number; axis: 'x' | 'y' }
  | { kind: 'label'; id: string; labelAt: number; along: (point: Point) => number }

/** The end a point gives, and the item it binds to (for the highlight). */
export function dropEnd(board: OpenBoard, point: Point, at: { scale: number; exclude: string | null }): { end: ConnectorEnd; target: string | null } {
  const accept = (id: string) => id !== at.exclude
  const dot = anchorAt(board, point, at.scale)
  if (dot && accept(dot.id)) return { end: { id: dot.id, anchor: dot.side }, target: dot.id }
  const item = nodeAtPoint(board, point, accept)
  if (item) return { end: { id: item.id, anchor: nearestSide(item, point) }, target: item.id }
  return { end: { x: Math.round(point.x), y: Math.round(point.y) }, target: null }
}

function connectorGrab(board: OpenBoard, hit: Extract<Hit, { kind: 'connector' }>): Grab | null {
  const layout = boardLayouts(board).find((candidate) => candidate.connection.id === hit.id)
  if (!layout) return null
  const { connection } = layout
  switch (hit.part) {
    case 'from':
    case 'to': {
      const other = connection.ends[hit.part === 'from' ? 'to' : 'from']
      return { kind: 'end', id: hit.id, which: hit.part, end: connection.ends[hit.part], exclude: isBound(other) ? other.id : null }
    }
    case 'bend': {
      const axis = layout.route.kind === 'line' ? layout.route.middle?.axis : undefined
      return axis ? { kind: 'bend', id: hit.id, bend: connection.bend, axis } : null
    }
    case 'label':
      return { kind: 'label', id: hit.id, labelAt: connection.labelAt, along: (point) => nearestOn(layout.line, point).t }
  }
}

/** What a press grabs, or null when it starts nothing (the Pointer's presses on items, for one). */
export function grabOf(board: OpenBoard, press: { hit: Hit; at: Point; tool: Tool }): Grab | null {
  const { hit, at, tool } = press
  switch (hit.kind) {
    case 'anchor':
      return { kind: 'new', from: { id: hit.id, anchor: hit.side }, exclude: hit.id }
    case 'connector':
      return connectorGrab(board, hit)
    case 'node':
    case 'handle':
      return tool === 'connection' ? { kind: 'new', from: { id: hit.id }, exclude: hit.id } : null
    case 'canvas':
      return tool === 'connection' ? { kind: 'new', from: { x: Math.round(at.x), y: Math.round(at.y) }, exclude: null } : null
    default:
      return null
  }
}
