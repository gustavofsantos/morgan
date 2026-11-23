// The selection info chip (#158), bottom-left: the count of selected items, or one item's size.
import { useSelector } from '@xstate/react'
import { useSyncExternalStore } from 'react'
import type { ActorRefFrom } from 'xstate'
import type { OpenBoard } from './openBoard'
import type { selectionMachine } from './selection'
import { selectionInfo } from './selectionLabel'

export function SelectionInfo({ selection, board }: { selection: ActorRefFrom<typeof selectionMachine>; board: OpenBoard }) {
  const view = useSyncExternalStore(board.view.subscribe, board.view.getSnapshot)
  const text = useSelector(selection, ({ context }) => selectionInfo(view, { ids: context.marquee?.ids ?? context.ids, resizing: context.resizePreview }))
  if (!text) return null
  return (
    <output className="board__chip board__selection-info" aria-label="Selection" data-board-chrome>
      {text}
    </output>
  )
}
