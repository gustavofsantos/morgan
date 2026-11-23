// An open board with its History (#154). The history machine lives here, above the board, so it
// outlives the swap: while a version is open, a read-only board of that version stands in for the
// live one (same id, so it opens at the same view), and "Back to now" brings the live board back.
import { useActorRef, useSelector } from '@xstate/react'
import type { ComponentProps } from 'react'
import { fromPromise } from 'xstate'
import { Board } from './Board'
import { boardHistoryMachine } from './boardHistory'
import { boardHistory, restoreBoardVersion } from './core'
import { HistoryPanel, VersionBanner } from './HistoryPanel'
import { openBoardVersion } from './scene/boardScene'

const historyLogic = boardHistoryMachine.provide({
  actors: {
    list: fromPromise(({ input }) => boardHistory(input.boardId, input.before)),
    openVersion: fromPromise(({ input }) => openBoardVersion(input.boardId, input.atSeq)),
    restore: fromPromise(({ input }) => restoreBoardVersion(input.boardId, input.atSeq)),
  },
})

export type BoardScreenProps = Omit<ComponentProps<typeof Board>, 'readOnly' | 'history' | 'banner'>

export function BoardScreen(props: BoardScreenProps) {
  const history = useActorRef(historyLogic, { input: { boardId: props.board.id } })
  const version = useSelector(history, (state) => state.context.version)
  const seq = useSelector(history, (state) => state.context.selected?.seqLast)
  const panel = <HistoryPanel actor={history} />
  if (!version) return <Board key="now" {...props} history={panel} />
  return <Board key={`v${seq}`} {...props} board={version} readOnly history={panel} banner={<VersionBanner actor={history} />} />
}
