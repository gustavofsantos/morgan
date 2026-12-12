import type { Line, Note } from '@morgan/protocol'

import { center, edgePoint, noteBox } from './geometry'
import type { Box } from './geometry'
import type { Gesture, Point, Selection } from './types'

interface Props {
  lines: Line[]
  notes: Record<string, Note>
  heights: Record<string, number>
  selected: Selection
  gesture: Gesture
}

/** The two ends of a line, where it leaves each note's edge. */
function ends(from: Box, to: Box): [Point, Point] {
  return [edgePoint(from, center(to)), edgePoint(to, center(from))]
}

const path = ([a, b]: [Point, Point]) => `M${a.x} ${a.y}L${b.x} ${b.y}`

function Drawing({ notes, heights, gesture }: Pick<Props, 'notes' | 'heights' | 'gesture'>) {
  if (gesture?.kind !== 'link') return null
  const note = notes[gesture.id]
  if (note == null) return null
  const box = noteBox(note, heights)
  return <path className="line-drawing" d={path([edgePoint(box, gesture.to), gesture.to])} />
}

/** Straight 1.5 px lines between notes, under the notes, each with a wider invisible stroke to click. */
export function Lines({ lines, notes, heights, selected, gesture }: Props) {
  return (
    <svg className="board-lines" aria-hidden="true">
      {lines.map((line) => {
        const from = notes[line.from]
        const to = notes[line.to]
        if (from == null || to == null) return null
        const d = path(ends(noteBox(from, heights), noteBox(to, heights)))
        const on = selected?.kind === 'line' && selected.id === line.id
        return (
          <g key={line.id} data-line={line.id} className={on ? 'line selected' : 'line'}>
            <path className="line-hit" d={d} />
            <path className="line-stroke" d={d} />
          </g>
        )
      })}
      <Drawing notes={notes} heights={heights} gesture={gesture} />
    </svg>
  )
}
