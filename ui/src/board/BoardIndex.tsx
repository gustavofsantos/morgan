// Every component and connection on the board, as a visually hidden list: canvas pixels have no
// accessible name, and components off screen or zoomed out are not mounted, so this list is what
// assistive technology and agents reading the page see (docs/design.md, "Interaction"). It sits
// outside the transformed world, so panning never touches it, and each item subscribes to its own
// content, so typing in one document re-renders one item.
import { useSelector } from '@xstate/react'
import { memo } from 'react'
import type { ActorRefFrom } from 'xstate'
import { contentTitle, postitText, type ContentDoc } from './content'
import type { connectionsMachine } from './connections'
import type { BoardConnection, BoardNode } from './model'
import type { BoardReplicas } from './replicas'
import { useContent } from './useContent'

function nodeLabel(node: BoardNode, content: ContentDoc | undefined): string {
  if (node.kind === 'session') return 'Agent session'
  if (node.kind === 'postit') return postitText(content) ? `Post-it: ${postitText(content)}` : 'Empty post-it'
  return contentTitle(content) || 'Untitled document'
}

const NodeItem = memo(function NodeItem({ node, replicas, selected }: { node: BoardNode; replicas: BoardReplicas; selected: boolean }) {
  const label = useContent(replicas, node.contentId, (content) => nodeLabel(node, content))
  return (
    <li data-board-item={node.id} data-kind={node.kind} data-x={node.x} data-y={node.y} data-w={node.w} data-h={node.h} data-selected={selected || undefined}>
      {label}
    </li>
  )
})

type EdgeProps = { edge: BoardConnection; names: (id: string) => string; selected: boolean; selectEdge: (id: string, edit: boolean) => void }

function EdgeItem({ edge, names, selected, selectEdge }: EdgeProps) {
  return (
    <li>
      <button
        type="button"
        data-edge-item={edge.id}
        data-from={edge.from}
        data-to={edge.to}
        aria-label={edge.label || `Connection from ${names(edge.from)} to ${names(edge.to)}`}
        aria-pressed={selected}
        onClick={() => selectEdge(edge.id, false)}
        onDoubleClick={() => selectEdge(edge.id, true)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          event.stopPropagation()
          selectEdge(edge.id, true)
        }}
      >
        {edge.label || 'Connection'}
      </button>
    </li>
  )
}

type Props = {
  nodes: readonly BoardNode[]
  edges: readonly BoardConnection[]
  replicas: BoardReplicas
  selectedIds: ReadonlySet<string>
  connections: ActorRefFrom<typeof connectionsMachine>
  selectEdge: (id: string, edit: boolean) => void
}

export function BoardIndex({ nodes, edges, replicas, selectedIds, connections, selectEdge }: Props) {
  const selectedEdge = useSelector(connections, ({ context }) => context.selectedId)
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const names = (id: string) => {
    const node = byId.get(id)
    return node ? nodeLabel(node, replicas.snapshot().contents.get(node.contentId)) : 'a removed item'
  }
  return (
    <ul className="board__index" aria-label="Board items">
      {nodes.map((node) => <NodeItem key={node.id} node={node} replicas={replicas} selected={selectedIds.has(node.id)} />)}
      {edges.map((edge) => <EdgeItem key={edge.id} edge={edge} names={names} selected={selectedEdge === edge.id} selectEdge={selectEdge} />)}
    </ul>
  )
}
