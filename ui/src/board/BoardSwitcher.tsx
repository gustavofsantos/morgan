// The board title chip doubles as the board switcher: it lists boards and runs the board
// commands. The machine is in boardSwitcherMachine.ts; this file wires it to the core and the DOM.
import { useActorRef, useSelector } from '@xstate/react'
import type { FormEvent, ReactNode } from 'react'
import { fromPromise } from 'xstate'
import { boardSwitcherMachine, sortBoards, type BoardCommand } from './boardSwitcherMachine'
import { createBoard, listBoards, renameBoard, setBoardArchived, setBoardPinned, type BoardInfo } from './core'

const UNTITLED = 'Untitled board'

async function runCommand(command: BoardCommand): Promise<BoardInfo[]> {
  if (command.kind === 'create') await createBoard(command.title)
  else if (command.kind === 'rename') await renameBoard(command.boardId, command.title)
  else if (command.kind === 'pin') await setBoardPinned(command.boardId, command.pinned)
  else await setBoardArchived(command.boardId, command.archived)
  return listBoards()
}

/** The trimmed text of a form's `title` field. */
function titleField(form: HTMLFormElement): string {
  const value = new FormData(form).get('title')
  return typeof value === 'string' ? value.trim() : ''
}

const switcherLogic = boardSwitcherMachine.provide({
  actors: {
    list: fromPromise(() => listBoards()),
    run: fromPromise(({ input }) => runCommand(input)),
  },
})

export function BoardSwitcher({
  currentId,
  title,
  onOpen,
  onHome,
  extra,
}: {
  currentId: string
  title: string
  onOpen: (boardId: string) => void
  /** Shows the `Whiteboards /` crumb in front of the title, which leaves for Home. */
  onHome?: (() => void) | undefined
  /** More chips after the title (the board's "Removed" list). */
  extra?: ReactNode
}) {
  const actor = useActorRef(switcherLogic)
  const open = useSelector(actor, (state) => !state.matches('closed'))
  const boards = useSelector(actor, (state) => state.context.boards)
  const renamingId = useSelector(actor, (state) => state.context.renamingId)
  const error = useSelector(actor, (state) => state.context.error)
  const busy = useSelector(actor, (state) => state.matches({ open: 'running' }))

  const submitNew = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    const name = titleField(form)
    actor.send({ type: 'COMMAND', command: { kind: 'create', title: name || UNTITLED } })
    form.reset()
  }

  return (
    <>
      <div className="board__crumbs" data-board-chrome>
        {onHome ? (
          <>
            <button type="button" className="board__chip board__home" data-board-chrome onClick={onHome}>
              Whiteboards
            </button>
            <span className="board__crumb-sep" aria-hidden="true">/</span>
          </>
        ) : null}
        <button
          type="button"
          className="board__chip board__title"
          data-board-chrome
          title={title}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => actor.send({ type: open ? 'CLOSE' : 'OPEN' })}
        >
          <span>{title}</span>
        </button>
        {extra}
      </div>
      {open && (
        <div
          role="dialog"
          aria-label="Boards"
          className="board-switcher"
          data-board-chrome
          onKeyDown={(event) => {
            if (event.key === 'Escape') actor.send({ type: 'CLOSE' })
          }}
        >
          <ul>
            {sortBoards(boards).map((board) => (
              <li key={board.board_id}>
                {renamingId === board.board_id ? (
                  <form
                    onSubmit={(event) => {
                      event.preventDefault()
                      const name = titleField(event.currentTarget)
                      actor.send({ type: 'COMMAND', command: { kind: 'rename', boardId: board.board_id, title: name } })
                    }}
                  >
                    <input
                      name="title"
                      aria-label="Board name"
                      defaultValue={board.title}
                      onKeyDown={(event) => {
                        if (event.key === 'Escape') actor.send({ type: 'RENAME_CANCEL' })
                      }}
                    />
                    <button type="submit" disabled={busy}>Save</button>
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      className="board-switcher__open"
                      aria-current={board.board_id === currentId ? 'true' : undefined}
                      onClick={() => {
                        if (board.board_id !== currentId) onOpen(board.board_id)
                        actor.send({ type: 'CLOSE' })
                      }}
                    >
                      {board.title}
                      {board.archived_at !== null ? ' (archived)' : ''}
                    </button>
                    <button type="button" disabled={busy} onClick={() => actor.send({ type: 'RENAME_START', boardId: board.board_id })}>
                      Rename
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-pressed={board.pinned}
                      onClick={() => actor.send({ type: 'COMMAND', command: { kind: 'pin', boardId: board.board_id, pinned: !board.pinned } })}
                    >
                      {board.pinned ? 'Unpin' : 'Pin'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => actor.send({ type: 'COMMAND', command: { kind: 'archive', boardId: board.board_id, archived: board.archived_at === null } })}
                    >
                      {board.archived_at === null ? 'Archive' : 'Unarchive'}
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
          <form onSubmit={submitNew}>
            <input name="title" aria-label="New board name" placeholder="New board name" />
            <button type="submit" disabled={busy}>New board</button>
          </form>
          {error && <p className="board-switcher__error" role="alert">{error}</p>}
        </div>
      )}
    </>
  )
}
