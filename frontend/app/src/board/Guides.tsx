import type { Note } from '@morgan/protocol'

import type { Box } from './geometry'
import { noteBox } from './geometry'
import type { Gesture } from './types'

interface Props {
  notes: Record<string, Note>
  heights: Record<string, number>
  gesture: Gesture
}

/** World pixels between a note and its guide, and the length of the guide's end ticks. */
const OFF = 8
const TICK = 3

/** A measure along a note's top (width) or left side (height), with a tick at each end. */
function measure(box: Box, side: 'w' | 'h'): string {
  if (side === 'w') {
    const y = box.y - OFF
    return `M${box.x} ${y - TICK}V${y + TICK}M${box.x} ${y}H${box.x + box.w}M${box.x + box.w} ${y - TICK}V${y + TICK}`
  }
  const x = box.x - OFF
  return `M${x - TICK} ${box.y}H${x + TICK}M${x} ${box.y}V${box.y + box.h}M${x - TICK} ${box.y + box.h}H${x + TICK}`
}

/** The sides to mark: the resized note's, and the note it matched when it matched one. */
function guides({ notes, heights, gesture }: Props): { key: string; d: string }[] {
  if (gesture?.kind !== 'resize') return []
  const self = notes[gesture.id]
  if (self == null) return []
  const marks: { key: string; d: string }[] = []
  for (const side of ['w', 'h'] as const) {
    const match = gesture.snapped[side]
    if (match == null) continue
    marks.push({ key: `${side}:self`, d: measure(noteBox(self, heights), side) })
    const other = match.id == null ? undefined : notes[match.id]
    if (other != null) marks.push({ key: `${side}:${other.id}`, d: measure(noteBox(other, heights), side) })
  }
  return marks
}

/** While a resize snaps, marks the matching sides so you see which note it matched. */
export function Guides(props: Props) {
  const marks = guides(props)
  if (marks.length === 0) return null
  return (
    <svg className="board-guides" aria-hidden="true" data-testid="snap-guides">
      {marks.map((mark) => <path key={mark.key} className="snap-guide" d={mark.d} />)}
    </svg>
  )
}
