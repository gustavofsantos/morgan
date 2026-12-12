import type { Board, Note } from '@morgan/protocol'

import { fillOf } from '../board/colors'
import { drawnHeight } from '../board/geometry'
import { lanes } from '../tasks/cards'

/** The most notes or cards a thumbnail draws. */
const MOST = 80
/** Room around the notes, in board units, so the outer ones do not touch the edge. */
const PAD = 60
/** A taskboard thumbnail: column width, gap, card height and how many cards a column shows. */
const LANE = { width: 100, gap: 12, card: 22, step: 28, cards: 6 }

function Whiteboard({ notes }: { notes: Note[] }) {
  const left = Math.min(...notes.map((note) => note.x)) - PAD
  const top = Math.min(...notes.map((note) => note.y)) - PAD
  const right = Math.max(...notes.map((note) => note.x + note.w)) + PAD
  const bottom = Math.max(...notes.map((note) => note.y + drawnHeight(note))) + PAD
  return (
    <svg viewBox={`${left} ${top} ${right - left} ${bottom - top}`} preserveAspectRatio="xMidYMid meet">
      {notes.toSorted((a, b) => a.z - b.z).map((note) => (
        <rect key={note.id} x={note.x} y={note.y} width={note.w} height={drawnHeight(note)} rx={14} fill={fillOf(note.color)} />
      ))}
    </svg>
  )
}

function Taskboard({ board, notes }: { board: Board; notes: Note[] }) {
  const columns = lanes(board, notes)
  const width = columns.length * (LANE.width + LANE.gap) + LANE.gap
  const height = LANE.gap * 2 + LANE.cards * LANE.step
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet">
      {columns.map((lane, index) => {
        const x = LANE.gap + index * (LANE.width + LANE.gap)
        return lane.cards.slice(0, LANE.cards).map((card, row) => (
          <rect key={card.id} x={x} y={LANE.gap + row * LANE.step} width={LANE.width} height={LANE.card} rx={6} fill={fillOf(card.color)} />
        ))
      })}
    </svg>
  )
}

/** Início's picture of a board: its notes where they are, or its columns with their first cards. */
export function Thumb({ board, notes }: { board: Board; notes: Note[] | undefined }) {
  const some = (notes ?? []).slice(0, MOST)
  const picture = board.layout === 'taskboard' ? <Taskboard board={board} notes={some} /> : <Whiteboard notes={some} />
  return <div className="thumb" aria-hidden="true">{some.length === 0 ? null : picture}</div>
}
