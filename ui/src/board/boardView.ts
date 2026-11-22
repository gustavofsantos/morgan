// What the DOM board shows of the scene store: its nodes in drawing order, the connections between
// them, and the board's title. An external store for `useSyncExternalStore`: the snapshot is rebuilt
// once per scene change, lazily, and unchanged records keep their node objects, so a memoized
// NodeView of an untouched node does not re-render.
import type { BoardConnection, BoardNode } from './model'
import { sceneConnections, sceneNodes, type NodeCache } from './scene/adapter'
import type { SceneStore } from './scene/store'

export type BoardView = {
  readonly nodes: readonly BoardNode[]
  readonly edges: readonly BoardConnection[]
  /** The board record's title; empty when it has none. */
  readonly title: string
  /** A visible node by id. */
  node: (id: string) => BoardNode | undefined
}

export type BoardViewStore = {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => BoardView
}

function buildView(scene: SceneStore, boardId: string, cache: NodeCache): BoardView {
  const records = scene.records()
  const nodes = sceneNodes(records, cache)
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const title = scene.get(boardId)?.fields.title
  return {
    nodes,
    edges: sceneConnections(records, nodes),
    title: typeof title === 'string' ? title : '',
    node: (id) => byId.get(id),
  }
}

export function createBoardView(scene: SceneStore, boardId: string): BoardViewStore {
  const cache: NodeCache = new WeakMap()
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
      view ??= buildView(scene, boardId, cache)
      return view
    },
  }
}
