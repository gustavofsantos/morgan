import type { Board } from '@morgan/protocol'
import { useState } from 'react'

import { Select } from '../ui/Select'
import { firstColumn } from './columns'
import type { TaskboardEvent } from './types'

interface Props {
  board: Board
  /** The column to delete. */
  column: string
  /** How many cards it has. */
  count: number
  send: (event: TaskboardEvent) => void
}

/** Deleting a column with cards: they keep their priority and lifetime and go to the column picked here. */
export function DeleteColumn({ board, column, count, send }: Props) {
  const others = board.columns.filter((known) => known.id !== column)
  const [to, setTo] = useState(firstColumn(others) ?? '')
  const name = board.columns.find((known) => known.id === column)?.name ?? ''
  const cancel = () => send({ type: 'cancelColumn' })
  return (
    <>
      <button type="button" className="scrim" aria-label="Cancel" onClick={cancel} />
      <div className="dialog" role="dialog" aria-label={`Delete the ${name} column`} onKeyDown={(event) => { if (event.key === 'Escape') cancel() }}>
        <h2>Delete the {name} column?</h2>
        <p>It has {count === 1 ? '1 card' : `${count} cards`}. They keep their priority and lifetime and move to the column you pick.</p>
        <div className="dialog-row">
          <span className="capt">Move cards to</span>
          <Select label="Move cards to" value={to} options={others.map((known) => ({ id: known.id, label: known.name }))} onChange={setTo} />
        </div>
        <div className="dialog-bar">
          <span className="capt">Undo for 8 s after</span>
          <span className="grow" />
          <button type="button" className="btn-quiet" onClick={cancel} autoFocus>Cancel</button>
          <button type="button" className="btn-danger" onClick={() => send({ type: 'removeColumn', to })}>Delete column</button>
        </div>
      </div>
    </>
  )
}
