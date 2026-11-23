// A connection laid out for one frame (#156): its placed ends, its route, the route as a polyline and
// where its label sits. The renderer, hit-testing, the label chips and the tools all ask here, with
// the same boxes (a gesture's preview applied), so a line and its label move together on one frame.
import type { BoardView } from '../boardView'
import type { BoardShape } from '../model'
import { onShape } from '../shapes'
import type { Drag } from '../connections'
import { placeEnds, type Box, type BoxOf, type PlacedEnd } from './ends'
import { pointAlong, polyline, routeOf, type Route } from './route'
import { NEW_CONNECTOR_ARROWS, DEFAULT_CONNECTOR_STYLE, isBound, type BoardConnection, type Point } from './spec'

export type ConnectorLayout = {
  connection: BoardConnection
  ends: { from: PlacedEnd; to: PlacedEnd }
  route: Route
  /** The route as points: hit-testing, the label and arrowheads use it. */
  line: Point[]
  label: Point
}

/** The id a connector being drawn has until it is written. */
export const DRAFT_ID = ''

export function layoutOf(connection: BoardConnection, boxOf: BoxOf): ConnectorLayout | undefined {
  const ends = placeEnds(connection.ends, boxOf)
  if (!ends) return undefined
  const route = routeOf(connection.routing, ends, connection.bend)
  const line = polyline(route)
  return { connection, ends, route, line, label: pointAlong(line, connection.labelAt) }
}

/** Item boxes from the board view, with the gesture in progress (moves, resizes) applied. */
export function itemBoxes(view: BoardView, preview: (id: string) => Box | undefined = () => undefined): BoxOf {
  return (id) => {
    const item = view.item(id)
    if (!item) return undefined
    const at = preview(id) ?? item
    const box = { x: at.x, y: at.y, w: at.w, h: at.h }
    // A shape's ends sit on its own outline, not its box (#155 shapes).
    if (item.kind !== 'shape') return box
    const { shape } = item as BoardShape
    return { ...box, inside: (point: Point) => onShape(shape, box, point) }
  }
}

/** A connector being drawn: from its first end to the pointer, with a new connector's arrow. */
export function draftConnection(drag: Extract<Drag, { kind: 'new' }>): BoardConnection {
  const bound = (end: typeof drag.from) => (isBound(end) ? end.id : null)
  return {
    id: DRAFT_ID, from: bound(drag.from), to: bound(drag.to), ends: { from: drag.from, to: drag.to }, label: '', labelAt: 0.5,
    routing: 'straight', arrows: { from: 'none', ...NEW_CONNECTOR_ARROWS }, bend: 0, style: DEFAULT_CONNECTOR_STYLE,
  }
}

/** A connector as the drag on it shows it. */
function dragged(connection: BoardConnection, drag: Drag): BoardConnection {
  switch (drag.kind) {
    case 'end': {
      const ends = { ...connection.ends, [drag.which]: drag.end }
      const id = isBound(drag.end) ? drag.end.id : null
      return { ...connection, ends, [drag.which]: id }
    }
    case 'bend':
      return { ...connection, bend: drag.bend }
    case 'label':
      return { ...connection, labelAt: drag.labelAt }
    default:
      return connection
  }
}

/** The board's connections as a drag shows them: the one dragged changed, a new one added last. */
export function withDrag(edges: readonly BoardConnection[], drag: Drag | null): readonly BoardConnection[] {
  if (!drag) return edges
  if (drag.kind === 'new') return [...edges, draftConnection(drag)]
  return edges.map((edge) => (edge.id === drag.id ? dragged(edge, drag) : edge))
}

/** Every connection that can be placed, laid out against the same boxes. */
export function layoutAll(edges: readonly BoardConnection[], boxOf: BoxOf): ConnectorLayout[] {
  return edges.flatMap((edge) => layoutOf(edge, boxOf) ?? [])
}

/** The connector a drag changes (the draft's id while drawing one), or null. */
export function draggedId(drag: Drag | null): string | null {
  if (!drag) return null
  return drag.kind === 'new' ? DRAFT_ID : drag.id
}

/** The board's connections laid out for this frame: previews and the drag in progress applied. */
export function frameLayouts(view: BoardView, at: { preview: (id: string) => Box | undefined; drag: Drag | null }): ConnectorLayout[] {
  return layoutAll(withDrag(view.edges, at.drag), itemBoxes(view, at.preview))
}
