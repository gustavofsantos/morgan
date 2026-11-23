import { useActorRef } from '@xstate/react'
import { useCallback } from 'react'
import { fromCallback } from 'xstate'
import type { BoardReplicas } from '../board/replicas'
import { docEditorMachine } from './docEditorMachine'
import { ConflictCards } from './ConflictCards'
import { mountEditor } from './editorView'

type DocEditorProps = { replicas: BoardReplicas; contentId: string; onEscape?: () => void }

export function DocLoading() {
  return <output className="doc-loading">Loading document…</output>
}

/** The live editor of an expanded doc node. */
export function DocEditor({ replicas, contentId, onEscape }: DocEditorProps) {
  const actor = useActorRef(
    docEditorMachine.provide({
      actors: { view: fromCallback(({ input }) => mountEditor({ element: input.element, replicas, contentId, onEscape })) },
    }),
  )
  // Stable: a new ref callback would unmount and remount the view on every render.
  const attach = useCallback((element: HTMLElement | null) => actor.send(element ? { type: 'MOUNT', element } : { type: 'UNMOUNT' }), [actor])
  return (
    <>
      <ConflictCards docId={contentId} />
      <div ref={attach} className="doc-editor" data-board-chrome data-node-scroll />
    </>
  )
}
