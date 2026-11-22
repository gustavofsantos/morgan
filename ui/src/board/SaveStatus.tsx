// The board's save chips: a content save that keeps failing (kept and retried), and a board edit
// the core refused (rolled back, so it is gone from the board).
import type { OpenBoard } from './openBoard'
import { useBoardSession } from './useBoard'

export function SaveStatus({ board }: { board: OpenBoard }) {
  const { saveError, rejected } = useBoardSession(board)
  return (
    <>
      {saveError ? (
        <div className="board__chip board__save-error" role="status" data-board-chrome title={saveError}>
          Not saved yet. Your changes are kept; retrying.
        </div>
      ) : null}
      {rejected ? (
        <div className="board__chip board__save-error" role="status" data-board-chrome title={rejected}>
          A board change could not be saved and was undone.
        </div>
      ) : null}
    </>
  )
}
