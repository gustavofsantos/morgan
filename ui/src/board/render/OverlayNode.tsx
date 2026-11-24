// One mounted component, rendered in its own React root by the overlay (#151). It reads its own node,
// selection, tags, session and writer from shared stores, so nothing the board renders reaches it and
// nothing it renders reaches the board.
import { useSelector } from '@xstate/react'
import { useSyncExternalStore, type ReactNode } from 'react'
import type { ActorRefFrom } from 'xstate'
import { writerFor } from '../activeWriters'
import { componentOf } from '../components/registry'
import { LocatorContext, type BoardLocator } from '../locate'
import { NodeView } from '../NodeView'
import type { OpenBoard } from '../openBoard'
import type { selectionMachine } from '../selection'
import type { TagRef } from '../../tags/core'
import type { BoardServices } from './boardServices'
import { ZoomContext } from '../../terminal/zoom'

export type OverlayDeps = {
  board: OpenBoard
  selection: ActorRefFrom<typeof selectionMachine>
  services: BoardServices
  locator: BoardLocator
}

const NO_TAGS: TagRef[] = []

function OverlayNode({ id, deps }: { id: string; deps: OverlayDeps }) {
  const { board, selection, services } = deps
  const node = useSyncExternalStore(board.view.subscribe, () => board.view.getSnapshot().node(id))
  const contentId = node?.contentId ?? ''
  const selected = useSelector(selection, ({ context }) => (context.marquee?.ids ?? context.ids).includes(id))
  const editing = useSelector(selection, ({ context }) => context.editingId === id)
  const tags = useSelector(services.tags, ({ context }) => context.tagsByTarget[contentId] ?? NO_TAGS)
  const allTags = useSelector(services.tags, ({ context }) => context.tags)
  const boards = useSelector(services.tags, ({ context }) => context.boardCounts[contentId] ?? 1)
  const session = useSelector(services.sessions, ({ context }) => (node?.kind === 'session' ? context.summaries[contentId] : undefined))
  const writer = useSelector(services.writers, ({ context }) => (node && componentOf(node.kind).content !== 'none' ? writerFor(context.writers, node, board.id) : undefined))
  if (!node) return null
  return (
    <NodeView
      node={node}
      selected={selected}
      editing={editing}
      replicas={board.replicas}
      selection={selection}
      tags={tags}
      allTags={allTags}
      boards={boards}
      session={session}
      writer={writer}
    />
  )
}

/** The element a component's root renders: the node, inside the board's locator. */
export function overlayElement(id: string, deps: OverlayDeps): ReactNode {
  return (
    <LocatorContext.Provider value={deps.locator}>
      <ZoomContext.Provider value={deps.services.zoom}>
        <OverlayNode id={id} deps={deps} />
      </ZoomContext.Provider>
    </LocatorContext.Provider>
  )
}
