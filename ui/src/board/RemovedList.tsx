// The "Removed" chip on a board and its list. The machine is in removedListMachine.ts.
import { useActorRef, useSelector } from '@xstate/react'
import { fromPromise } from 'xstate'
import { removedItems, restoreNode, type RemovedItem } from './core'
import { removedListMachine } from './removedListMachine'

const removedLogic = removedListMachine.provide({
  actors: {
    list: fromPromise(({ input }) => removedItems(input.boardId)),
    restore: fromPromise(({ input }) => restoreNode(input.boardId, input.nodeId)),
  },
})

const plainError = (message: string) => message.replace(/^Error: /, '')

export function RemovedList({ boardId }: { boardId: string }) {
  const actor = useActorRef(removedLogic, { input: { boardId } })
  const open = useSelector(actor, (state) => !state.matches('closed'))
  const loading = useSelector(actor, (state) => state.matches({ open: 'loading' }))
  const items = useSelector(actor, (state) => state.context.items)
  const restoring = useSelector(actor, (state) => state.context.restoring)
  const error = useSelector(actor, (state) => state.context.error)
  return (
    <>
      <button
        type="button"
        className="board__chip board__removed-chip"
        data-board-chrome
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => actor.send({ type: open ? 'CLOSE' : 'OPEN' })}
      >
        Removed
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Removed from this board"
          className="board-removed"
          data-board-chrome
          onKeyDown={(event) => {
            if (event.key === 'Escape') actor.send({ type: 'CLOSE' })
          }}
        >
          <p className="board-removed__heading">Removed from this board</p>
          {items.length === 0 && !loading && !error ? <p className="board-removed__empty">Nothing removed.</p> : null}
          <ul>
            {items.map((item) => (
              <li key={item.node_id}>
                <span className="board-removed__kind">{kindLabel(item.kind)}</span>
                <span className="board-removed__title" title={item.title}>
                  {item.title.trim() || emptyTitle(item.kind)}
                </span>
                <button type="button" disabled={restoring !== null} onClick={() => actor.send({ type: 'RESTORE', nodeId: item.node_id })}>
                  Restore
                </button>
              </li>
            ))}
          </ul>
          {error ? <p className="board-removed__error" role="alert">{plainError(error)}</p> : null}
        </div>
      )}
    </>
  )
}

const KIND_LABELS: Record<RemovedItem['kind'], string> = { doc: 'Document', postit: 'Note', todo: 'Todo list', session: 'Session', terminal: 'Terminal' }
const EMPTY_TITLES: Record<RemovedItem['kind'], string> = { doc: 'Untitled document', postit: 'Empty note', todo: 'Untitled list', session: 'Untitled session', terminal: 'Terminal' }
const kindLabel = (kind: RemovedItem['kind']) => KIND_LABELS[kind] ?? 'Document'
const emptyTitle = (kind: RemovedItem['kind']) => EMPTY_TITLES[kind] ?? 'Untitled document'
