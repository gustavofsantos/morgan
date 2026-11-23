// What the DOM board shows of the scene store: its nodes in drawing order, the connections between
// them, and the board's title. An external store for `useSyncExternalStore`: the snapshot is rebuilt
// once per scene change, lazily, and unchanged records keep their node objects, so a memoized
// NodeView of an untouched node does not re-render.
import type { BoardConnection, BoardNode, BoardShape, BoardText } from './model'
import { byDrawingOrder, sceneConnections, sceneNodes, sceneShapes, sceneTexts, type NodeCache, type ShapeCache, type TextCache } from './scene/adapter'
import type { SceneStore } from './scene/store'

export type BoardView = {
  readonly nodes: readonly BoardNode[]
  readonly edges: readonly BoardConnection[]
  /** The board record's title; empty when it has none. */
  readonly title: string
  /** The shapes (#155) in drawing order: drawn on the canvas, never mounted. */
  readonly shapes: readonly BoardShape[]
  /** Text items (#157) in drawing order: drawn on the canvas, edited in place. */
  readonly texts: readonly BoardText[]
  /** Nodes, shapes and text together in drawing order: what can be selected, moved and resized. */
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

type Caches = { nodes: NodeCache; shapes: ShapeCache; texts: TextCache }

function buildView(scene: SceneStore, boardId: string, caches: Caches): BoardView {
  const records = scene.records()
  const nodes = sceneNodes(records, caches.nodes)
  const shapes = sceneShapes(records, caches.shapes)
  const texts = sceneTexts(records, caches.texts)
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const placed: BoardNode[] = [...shapes, ...texts]
  const itemsById = new Map<string, BoardNode>([...byId, ...placed.map((item): [string, BoardNode] => [item.id, item])])
  const title = scene.get(boardId)?.fields.title
  const items = placed.length === 0 ? nodes : [...nodes, ...placed].toSorted(byDrawingOrder)
  return {
    nodes,
    shapes,
    texts,
    items,
    edges: sceneConnections(records, items),
    title: typeof title === 'string' ? title : '',
    node: (id) => byId.get(id),
    item: (id) => itemsById.get(id),
  }
}

export function createBoardView(scene: SceneStore, boardId: string): BoardViewStore {
  const caches: Caches = { nodes: new WeakMap(), shapes: new WeakMap(), texts: new WeakMap() }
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
