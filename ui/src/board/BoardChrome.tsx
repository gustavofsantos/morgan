// The board's chrome over the canvas: the removal toast with Undo, a switch notice, the save chips,
// the zoom chip, the selection info chip (#158), and the in-place editor of a shape's text (#155).
import { useSelector } from '@xstate/react'
import { applyCommand } from './commands'
import type { Machines } from './gestures'
import { SaveStatus } from './SaveStatus'
import { SelectionInfo } from './SelectionInfo'
import { ShapeTextEditor } from './ShapeTextEditor'
import { BoardTextEditor } from './BoardTextEditor'
import { ZoomLabel } from './Toolbar'

export function BoardChrome({ machines, notice, readOnly }: { machines: Machines; notice: string; readOnly: boolean }) {
  const { removals, actor, selection, board } = machines
  const toast = useSelector(removals, (state) => (state.matches('shown') ? state.context.message : ''))
  return (
    <>
      {toast ? (
        <div className="board__chip board__toast" role="status" data-board-chrome>
          {toast}
          <button type="button" onClick={() => applyCommand({ type: 'UNDO_ARCHIVE' }, machines)}>Undo</button>
        </div>
      ) : null}
      {notice ? (
        <div className="board__chip board__save-error" role="status" data-board-chrome>
          {notice}
        </div>
      ) : null}
      <SaveStatus board={board} />
      <ZoomLabel actor={actor} />
      {readOnly ? null : <SelectionInfo selection={selection} board={board} />}
      {readOnly ? null : <ShapeTextEditor machines={machines} />}
      {readOnly ? null : <BoardTextEditor machines={machines} />}
    </>
  )
}
