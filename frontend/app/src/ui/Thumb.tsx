import type { Board, BoardContent, Note, Task } from '@morgan/protocol'

import { fillOf } from '../board/colors'
import { drawnHeight } from '../board/geometry'

/** What Início draws of a board: a whiteboard's notes, a taskboard's tasks. */
export type Thumbs = Pick<BoardContent, 'notes' | 'tasks'>

/** The most notes or tasks a thumbnail draws. */
const MOST = 80
/** Room around the notes, in board units, so the outer ones do not touch the edge. */
const PAD = 60
/** A taskboard thumbnail: column width, gap, card height and how many cards a column shows. */
const LANE = { width: 100, gap: 12, card: 22, step: 28, cards: 6 }

function Whiteboard({ notes: all }: { notes: Note[] }) {
  const notes = all.slice(0, MOST)
  const left = Math.min(...notes.map((note) => note.x)) - PAD
  const top = Math.min(...notes.map((note) => note.y)) - PAD
  const right = Math.max(...notes.map((note) => note.x + note.w)) + PAD
  const bottom = Math.max(...notes.map((note) => note.y + drawnHeight(note))) + PAD
  return (
    <svg viewBox={`${left} ${top} ${right - left} ${bottom - top}`} preserveAspectRatio="xMidYMid meet">
      {notes.toSorted((a, b) => a.z - b.z).map((note) => (
        <rect key={note.id} x={note.x} y={note.y} width={note.w} height={drawnHeight(note)} rx={14} fill={fillOf(note.color)}
          stroke={note.color === 'white' ? '#d4d4cf' : undefined} vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  )
}

function Taskboard({ board, tasks }: { board: Board; tasks: Task[] }) {
  const columns = board.statuses.filter((status) => status.category !== 'canceled')
    .map((status) => tasks.filter((task) => task.status === status.id).toSorted((a, b) => (a.order < b.order ? -1 : 1)))
  const width = columns.length * (LANE.width + LANE.gap) + LANE.gap
  const height = LANE.gap * 2 + LANE.cards * LANE.step
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="xMidYMid meet">
      {columns.map((lane, index) => {
        const x = LANE.gap + index * (LANE.width + LANE.gap)
        return lane.slice(0, LANE.cards).map((task, row) => (
          <rect key={task.id} x={x} y={LANE.gap + row * LANE.step} width={LANE.width} height={LANE.card} rx={6} fill="#fff" stroke="#d4d4cf" vectorEffect="non-scaling-stroke" />
        ))
      })}
    </svg>
  )
}

/** Início's picture of a board: its notes where they are, or its statuses with their first tasks. */
export function Thumb({ board, items }: { board: Board; items: Thumbs | undefined }) {
  const taskboard = board.layout === 'taskboard'
  const some = taskboard ? (items?.tasks ?? []).slice(0, MOST) : (items?.notes ?? []).slice(0, MOST)
  const picture = taskboard ? <Taskboard board={board} tasks={items?.tasks ?? []} /> : <Whiteboard notes={items?.notes ?? []} />
  return <div className="thumb" aria-hidden="true">{some.length === 0 ? null : picture}</div>
}
