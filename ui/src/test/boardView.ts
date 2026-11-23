// A hand-built `BoardView` for tests that need no scene store: nodes, shapes, and connections.
import type { BoardView } from '../board/boardView'
import { DEFAULT_CONNECTOR_STYLE } from '../board/connectors/spec'
import type { BoardConnection, BoardNode, BoardShape } from '../board/model'

/** A connection between two items, bound by id, as migrated connections are: no anchor, straight, no arrows. */
export function connection(id: string, { from, to, label = '' }: { from: string; to: string; label?: string }): BoardConnection {
  return {
    id, from, to, ends: { from: { id: from }, to: { id: to } }, label, labelAt: 0.5, routing: 'straight',
    arrows: { from: 'none', to: 'none' }, bend: 0, style: DEFAULT_CONNECTOR_STYLE,
  }
}

export function fakeView(nodes: readonly BoardNode[], options: { shapes?: readonly BoardShape[]; edges?: readonly BoardConnection[]; title?: string } = {}): BoardView {
  const shapes = options.shapes ?? []
  const items = [...nodes, ...shapes]
  return {
    nodes,
    shapes,
    texts: [],
    items,
    edges: options.edges ?? [],
    title: options.title ?? '',
    node: (id) => nodes.find((node) => node.id === id),
    item: (id) => items.find((item) => item.id === id),
  }
}
