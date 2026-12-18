import type { Note, Priority } from '@morgan/protocol'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { shopOf } from '../stories/shop'
import { Card } from './Card'
import type { TaskboardEvent } from './types'

type Which = 'photos' | 'texts' | 'untitled'

interface Args {
  which: Which
  agent: boolean
  dragging: boolean
  priority: Priority
  /** Days since it was written. */
  age: number
  send: (event: TaskboardEvent) => void
}

const NOW = Date.UTC(2026, 11, 18)
const DAY = 86_400_000

const pick = (cards: Note[], which: Which): Note => {
  const photos = cards.find((card) => card.text.startsWith('Fotos')) as Note
  if (which === 'untitled') return { ...photos, text: '' }
  return which === 'photos' ? photos : cards.find((card) => card.text.startsWith('Texto das')) as Note
}

const meta = {
  title: 'Kanban/Card',
  parameters: { docs: { description: { component: 'A note in a column: its first line as the title; under it its priority, a mark when it has a description, and its lifetime. Click opens it; drag moves it.' } } },
  args: { which: 'photos', agent: false, dragging: false, priority: 'normal', age: 6, send: fn() },
  argTypes: {
    which: { control: 'inline-radio', options: ['photos', 'texts', 'untitled'] },
    priority: { control: 'inline-radio', options: ['low', 'normal', 'important'] },
  },
  render: ({ which, priority, age, ...args }, context) => {
    const card = { ...pick(shopOf(context).tasks.notes, which), priority, createdAt: NOW - age * DAY, columnAt: NOW - DAY }
    return <div className="column" style={{ margin: 24 }}><Card {...args} card={card} now={NOW} /></div>
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

/** A title and a description: the mark says it has more. */
export const WithDescription: Story = { name: 'With a description' }

/** Only a title. */
export const TitleOnly: Story = { name: 'Title only', args: { which: 'texts' } }

/** Important, three weeks old. */
export const Important: Story = { args: { priority: 'important', age: 21 } }

/** Low. */
export const Low: Story = { args: { priority: 'low', age: 30 } }

/** No text yet. */
export const Untitled: Story = { args: { which: 'untitled' } }

/** An agent is writing it. */
export const AgentEditing: Story = { name: 'Agent editing', args: { agent: true } }

/** Being dragged to another place. */
export const Dragging: Story = { args: { dragging: true } }

/** Markdown in the title. */
export const WithMarkdown: Story = {
  name: 'With Markdown',
  render: (args, context) => {
    const card = { ...shopOf(context).tasks.notes[0], text: 'Review **the returns** page until `Friday`' }
    return <div className="column" style={{ margin: 24 }}><Card agent={args.agent} dragging={args.dragging} send={args.send} card={card} now={NOW} /></div>
  },
}
