// Every component on the board, as a visually hidden list: canvas pixels have no accessible name, and
// components off screen or zoomed out are not mounted, so this list is what assistive technology and
// agents reading the page see (docs/design.md, "Interaction"). It sits outside the transformed world,
// so panning never touches it.
import { useDeferredValue, useSyncExternalStore } from 'react'
import { contentTitle, postitText } from './content'
import type { BoardNode } from './model'
import type { BoardReplicas } from './replicas'

function label(node: BoardNode, contents: ReturnType<BoardReplicas['snapshot']>['contents']): string {
  if (node.kind === 'session') return 'Agent session'
  const content = contents.get(node.contentId)
  if (node.kind === 'postit') return postitText(content) ? `Post-it: ${postitText(content)}` : 'Empty post-it'
  return contentTitle(content) || 'Untitled document'
}

export function BoardIndex({ nodes, replicas, selectedIds }: { nodes: readonly BoardNode[]; replicas: BoardReplicas; selectedIds: ReadonlySet<string> }) {
  const live = useSyncExternalStore(replicas.subscribe, () => replicas.snapshot().contents)
  // Typing in a document must not wait for 2,000 list items to re-render.
  const contents = useDeferredValue(live)
  return (
    <ul className="board__index" aria-label="Board items">
      {nodes.map((node) => (
        <li key={node.id} data-board-item={node.id} data-kind={node.kind} data-x={node.x} data-y={node.y} data-w={node.w} data-h={node.h} data-selected={selectedIds.has(node.id) || undefined}>
          {label(node, contents)}
        </li>
      ))}
    </ul>
  )
}
