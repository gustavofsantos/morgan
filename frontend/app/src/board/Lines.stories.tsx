import type { Meta, StoryObj } from '@storybook/react-vite'

import { shopOf } from '../stories/shop'
import { staged } from '../stories/Stage'
import { Lines } from './Lines'
import { NoteView } from './NoteView'
import type { Gesture } from './types'

interface Args {
  /** The first line is selected. */
  selected: boolean
  /** A line being drawn from the first note to the empty wall. */
  drawing: boolean
}

const meta = {
  title: 'Whiteboard/Linhas',
  parameters: { docs: { description: { component: 'Straight lines between notes, drawn under them; a wider invisible stroke takes the click.' } } },
  decorators: [staged(520)],
  args: { selected: false, drawing: false },
  render: ({ selected, drawing }, context) => {
    const { summer } = shopOf(context)
    const notes = Object.fromEntries(summer.notes.map((note) => [note.id, note]))
    const first = summer.lines[0]
    const gesture: Gesture = drawing ? { kind: 'link', id: summer.notes[0].id, to: { x: -40, y: 420 } } : null
    return (
      <div className="board-world" style={{ transform: 'translate(120px, 80px) scale(.8)' }}>
        <Lines lines={summer.lines} notes={notes} heights={{}} selected={selected ? { kind: 'line', id: first.id } : null} gesture={gesture} diagrams={[]} />
        {summer.notes.map((note) => (
          <NoteView key={note.id} note={note} selected={false} editing={null} measure={() => undefined} onType={() => {}} onFinish={() => {}} />
        ))}
      </div>
    )
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

/** Straight 1.5 px lines from edge to edge, under the notes. */
export const Linhas: Story = {}

/** A selected line turns blue; Delete removes it. */
export const Selecionada: Story = { args: { selected: true } }

/** Dragging from a note's handle draws a dashed line until it lands on another note. */
export const Desenhando: Story = { args: { drawing: true } }
