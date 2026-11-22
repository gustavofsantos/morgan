// The DOM components of the board: only the ones the renderer marks visible (near the viewport, or
// being edited or dragged). Zoomed out, none are mounted; the canvas draws them (#151).
import type { ActorRefFrom } from 'xstate'
import { boardCountFor, tagsFor } from '../tags/useTagIndex'
import type { TagIndexSnapshot } from '../tags/tagIndex'
import type { ActiveWriter } from '../session/changesCore'
import type { SessionSummary } from '../session/sessionCore'
import { writerFor } from './activeWriters'
import type { BoardNode } from './model'
import { NodeView } from './NodeView'
import type { BoardReplicas } from './replicas'
import type { VisibleSet } from './render/visibleNodes'
import type { selectionMachine } from './selection'

export { BoardIndex } from './BoardIndex'

type Props = {
  boardId: string
  nodes: readonly BoardNode[]
  visible: VisibleSet
  selectedIds: ReadonlySet<string>
  editingId: string | null | undefined
  replicas: BoardReplicas
  selection: ActorRefFrom<typeof selectionMachine>
  tagIndex: TagIndexSnapshot
  sessions: Record<string, SessionSummary | undefined>
  writers: readonly ActiveWriter[]
}

export function NodeLayer({ boardId, nodes, visible, selectedIds, editingId, replicas, selection, tagIndex, sessions, writers }: Props) {
  const shown = visible.all ? nodes : nodes.filter((node) => visible.ids.has(node.id))
  return shown.map((node) => (
    <NodeView
      key={node.id}
      node={node}
      selected={selectedIds.has(node.id)}
      editing={editingId === node.id}
      replicas={replicas}
      selection={selection}
      tags={tagsFor(tagIndex, node.contentId)}
      allTags={tagIndex.tags}
      boards={boardCountFor(tagIndex, node.contentId)}
      session={node.kind === 'session' ? sessions[node.contentId] : undefined}
      writer={node.kind === 'session' ? undefined : writerFor(writers, node, boardId)}
    />
  ))
}
