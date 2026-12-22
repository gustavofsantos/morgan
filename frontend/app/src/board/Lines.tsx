import type { Arrow, Diagram, Line, Note } from '@morgan/protocol'

import { center, edgePoint, noteBox } from './geometry'
import type { Box } from './geometry'
import { edgeText, frameOf } from './diagram-state'
import type { Gesture, Point, Selection } from './types'

interface Props {
  lines: Line[]
  notes: Record<string, Note>
  heights: Record<string, number>
  selected: Selection
  gesture: Gesture
  diagrams: Diagram[]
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

/** The arrowhead of a typed connection's end: the marker sits at the end, pointing along the line. */
const ARROWHEAD: Record<Arrow, ('start' | 'end')[]> = { fim: ['end'], dois_lados: ['start', 'end'], nenhuma: [] }

const lineClass = (selected: boolean, typed: boolean) => {
  if (selected) return 'line selected'
  return typed ? 'line typed' : 'line'
}

/** A connection's words cut to the room between its notes (a steep line leaves room beside it); hovering the line says all of it. */
export function fitLabel(text: string, [a, b]: [Point, Point]): string {
  const dx = Math.abs(b.x - a.x)
  const room = dx > Math.abs(b.y - a.y) ? dx : Math.max(dx, 220)
  const most = Math.max(8, Math.floor(room / 6.5))
  return text.length <= most ? text : `${text.slice(0, most - 1).trimEnd()}…`
}

/** The middle of a typed connection, where its verb and label read. */
function Label({ line, diagram, ends: [a, b] }: { line: Line; diagram: Diagram | undefined; ends: [Point, Point] }) {
  const text = edgeText(diagram, line.edgeType, line.label)
  return <text className="line-label" x={(a.x + b.x) / 2} y={(a.y + b.y) / 2 - 6} textAnchor="middle">{fitLabel(text, [a, b])}</text>
}

/** Straight 1.5 px lines between notes, under the notes. A typed connection has its arrow and its verb; each line has a wider invisible stroke to click. */
export function Lines({ lines, notes, heights, selected, gesture, diagrams }: Props) {
  return (
    <svg className="board-lines" aria-hidden="true">
      <defs>
        <marker id="arrow-end" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" />
        </marker>
      </defs>
      {lines.map((line) => {
        const from = notes[line.from]
        const to = notes[line.to]
        if (from == null || to == null) return null
        const [a, b] = ends(noteBox(from, heights), noteBox(to, heights))
        const d = path([a, b])
        const on = selected?.kind === 'line' && selected.id === line.id
        const typed = line.edge === 'typed'
        const heads = typed && line.arrow != null ? ARROWHEAD[line.arrow] : []
        const markers = { markerStart: heads.includes('start') ? 'url(#arrow-end)' : undefined, markerEnd: heads.includes('end') ? 'url(#arrow-end)' : undefined }
        return (
          <g key={line.id} data-line={line.id} className={lineClass(on, typed)}>
            <path className="line-hit" d={d}>{typed ? <title>{edgeText(frameOf(diagrams, line.diagram), line.edgeType, line.label)}</title> : null}</path>
            <path className="line-stroke" d={d} {...markers} />
            {typed ? <Label line={line} diagram={frameOf(diagrams, line.diagram)} ends={[a, b]} /> : null}
          </g>
        )
      })}
      <Drawing notes={notes} heights={heights} gesture={gesture} />
    </svg>
  )
}
