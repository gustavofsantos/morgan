// A hand-built `BoardView` for tests that need no scene store: nodes, shapes, and connections.
import type { BoardView } from '../board/boardView'
import type { BoardConnection, BoardNode, BoardShape } from '../board/model'

export function fakeView(nodes: readonly BoardNode[], options: { shapes?: readonly BoardShape[]; edges?: readonly BoardConnection[]; title?: string } = {}): BoardView {
  const shapes = options.shapes ?? []
  const items = [...nodes, ...shapes]
  return {
    nodes,
    shapes,
    items,
    edges: options.edges ?? [],
    title: options.title ?? '',
    node: (id) => nodes.find((node) => node.id === id),
    item: (id) => items.find((item) => item.id === id),
  }
}
