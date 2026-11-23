// What the DOM board shows of the scene store: its nodes in drawing order, the connections between
// them, and the board's title. An external store for `useSyncExternalStore`: the snapshot is rebuilt
// once per scene change, lazily, and unchanged records keep their node objects, so a memoized
// NodeView of an untouched node does not re-render.
import type { BoardConnection, BoardNode, BoardShape } from './model'
import { byDrawingOrder, sceneConnections, sceneNodes, sceneShapes, type NodeCache, type ShapeCache } from './scene/adapter'
import type { SceneStore } from './scene/store'

export type BoardView = {
  readonly nodes: readonly BoardNode[]
  readonly edges: readonly BoardConnection[]
  /** The board record's title; empty when it has none. */
  readonly title: string
  /** The shapes (#155) in drawing order: drawn on the canvas, never mounted. */
  readonly shapes: readonly BoardShape[]
  /** Nodes and shapes together in drawing order: what can be selected, moved and resized. */
  readonly items: readonly BoardNode[]
  /** A visible node by id. */
  node: (id: string) => BoardNode | undefined
  /** A visible node or shape by id. */
  item: (id: string) => BoardNode | undefined
}

export type BoardViewStore = {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => BoardView
}

type Caches = { nodes: NodeCache; shapes: ShapeCache }

function buildView(scene: SceneStore, boardId: string, caches: Caches): BoardView {
  const records = scene.records()
  const nodes = sceneNodes(records, caches.nodes)
  const shapes = sceneShapes(records, caches.shapes)
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const itemsById = new Map<string, BoardNode>([...byId, ...shapes.map((shape): [string, BoardNode] => [shape.id, shape])])
  const title = scene.get(boardId)?.fields.title
  const items = shapes.length === 0 ? nodes : [...nodes, ...shapes].toSorted(byDrawingOrder)
  return {
    nodes,
    shapes,
    items,
    edges: sceneConnections(records, items),
    title: typeof title === 'string' ? title : '',
    node: (id) => byId.get(id),
    item: (id) => itemsById.get(id),
  }
}

export function createBoardView(scene: SceneStore, boardId: string): BoardViewStore {
  const caches: Caches = { nodes: new WeakMap(), shapes: new WeakMap() }
  const listeners = new Set<() => void>()
  let view: BoardView | null = null
  scene.subscribeAll(() => {
    view = null
    for (const listener of listeners) listener()
  })
  return {
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    getSnapshot() {
      view ??= buildView(scene, boardId, caches)
      return view
    },
  }
}
