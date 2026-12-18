import type { Note } from '@morgan/protocol'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { action } from 'storybook/actions'
import { fn } from 'storybook/test'

import { addendaMachine } from '../addenda/machine'
import { TEXTS } from '../markdown/Markdown.stories'
import { childOf } from '../stories/harness'
import { withMarkdown } from '../stories/markdown'
import { shopOf } from '../stories/shop'
import { staged } from '../stories/Stage'
import { CardSheet } from './CardSheet'
import type { TaskboardEvent } from './types'

const NOW = Date.UTC(2026, 11, 18)

interface Args {
  /** The card that came from the summer whiteboard. */
  sent: boolean
  send: (event: TaskboardEvent) => void
  onOrigin: (board: string) => void
}

const meta = {
  title: 'Kanban/Open card',
  parameters: { docs: { description: { component: 'An open card over the dimmed board: its address, column, priority and lifetime, then the title and the description, and Delete card.' } } },
  decorators: [staged(520)],
  args: { sent: false, send: fn(), onOrigin: fn() },
  render: ({ sent, ...args }, context) => {
    const { tasks, sample, morgan } = shopOf(context)
    const card = tasks.notes.find((note) => (sent ? note.originBoardId != null : note.text.startsWith('Fotos'))) as Note
    const addenda = childOf(addendaMachine, { morgan }, action('app'))
    return <CardSheet {...args} card={card} board={tasks.board} addenda={addenda} origin={sent ? sample.summer.title : null} now={NOW} onCopy={fn()} />
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

/** A card with a title and more text. */
export const Card: Story = {}

/** A card sent from a whiteboard: "Came from" goes back to it; its addendum shows open below the text. */
export const FromAWhiteboard: Story = { name: 'From a whiteboard', args: { sent: true } }

/** The description drawn as Markdown: the diagram; a click on the text shows its source. */
export const WithADiagram: Story = {
  name: 'With a diagram',
  decorators: [withMarkdown],
  render: (args, context) => {
    const { tasks, morgan } = shopOf(context)
    const card = { ...tasks.notes[0], text: TEXTS.diagram, color: 'blue' as const }
    return <CardSheet send={args.send} onOrigin={args.onOrigin} card={card} board={tasks.board} addenda={childOf(addendaMachine, { morgan }, action('app'))} origin={null} now={NOW} />
  },
}
