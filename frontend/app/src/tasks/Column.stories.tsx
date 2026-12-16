import type { NoteColor } from '@morgan/protocol'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { NOTE_COLORS } from '../board/colors'
import { shopOf } from '../stories/shop'
import { lanes } from './cards'
import { Column } from './Column'
import type { TaskboardEvent } from './types'

type Which = 'maybe' | 'doing' | 'done' | 'later'

interface Args {
  column: Which
  /** The column has no cards (on an empty taskboard, the first column says how to start). */
  empty: boolean
  hint: boolean
  /** The composer is open here, in this colour. */
  composing: boolean
  color: NoteColor
  /** A card was just saved from the composer, and this is the next one. */
  chained: boolean
  naming: boolean
  /** Depois shows all its cards. */
  unfolded: boolean
  agent: boolean
  send: (event: TaskboardEvent) => void
}

const meta = {
  title: 'Taskboard/Coluna',
  parameters: { docs: { description: { component: 'A taskboard column: its name (click renames), the count, + and its cards, top first. Depois folds past three cards.' } } },
  args: {
    column: 'doing', empty: false, hint: false, composing: false, color: 'yellow', chained: false, naming: false,
    unfolded: false, agent: false, send: fn(),
  },
  argTypes: {
    column: { control: 'inline-radio', options: ['maybe', 'doing', 'done', 'later'] },
    color: { control: 'select', options: NOTE_COLORS.map((color) => color.id) },
  },
  render: ({ column, empty, composing, color, chained, agent, ...args }, context) => {
    const { tasks, sample } = shopOf(context)
    const lane = lanes(tasks.board, tasks.notes).find((one) => one.column.id === column)
    if (lane == null) return <p>Sem coluna</p>
    const shown = empty ? { ...lane, cards: [] } : lane
    const agentNotes = new Set(agent ? lane.cards.slice(0, 1).map((card) => card.id) : [])
    return (
      <div style={{ padding: 24 }}>
        <Column {...args} lane={shown} composer={composing ? { color, chained } : null} origins={new Map([[sample.summer.id, sample.summer.title]])}
          dragging={null} drag={{ over: null, offset: { x: 0, y: 0 } }} agentNotes={agentNotes} />
      </div>
    )
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

/** Cards, top first. */
export const Fazendo: Story = {}

/** A card sent from a whiteboard names it. */
export const Talvez: Story = { args: { column: 'maybe' } }

/** Depois folds past three cards… */
export const DepoisRecolhida: Story = { name: 'Depois recolhida', args: { column: 'later' } }

/** …and "+ N cartões" shows the rest. */
export const DepoisAberta: Story = { name: 'Depois aberta', args: { column: 'later', unfolded: true } }

/** The first column of an empty taskboard says how to start. */
export const Vazia: Story = { args: { column: 'maybe', empty: true, hint: true } }

/** The composer open at the top. */
export const Escrevendo: Story = { args: { composing: true } }

/** After Enter: the card is saved and the next one opens. */
export const ProximoCartao: Story = { name: 'Próximo cartão', args: { composing: true, chained: true, color: 'green' } }

/** Renaming the column. */
export const Renomeando: Story = { args: { naming: true } }

/** An agent is writing a card. */
export const AgenteEditando: Story = { name: 'Agente editando', args: { agent: true } }
