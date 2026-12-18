import type { NoteColor } from '@morgan/protocol'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { shopOf } from '../stories/shop'
import { lanes } from './cards'
import { Column } from './Column'
import type { TaskboardEvent } from './types'

type Which = 'maybe' | 'doing' | 'done' | 'later'

interface Args {
  column: Which
  empty: boolean
  /** The column's colour; none is the plain grey. */
  color: NoteColor | 'none'
  collapsed: boolean
  /** A card limit, 0 for none. */
  limit: number
  /** The composer is open here. */
  composing: boolean
  /** A card was just added from the composer, and this is the next one. */
  chained: boolean
  editing: 'none' | 'name' | 'limit'
  agent: boolean
  send: (event: TaskboardEvent) => void
}

const NOW = Date.UTC(2026, 11, 18)

const meta = {
  title: 'Kanban/Column',
  parameters: { docs: { description: { component: 'A kanban column: colour, name (double-click renames), the count or count/limit, its menu, its cards top first and Add card. Folded, it is a narrow strip.' } } },
  args: {
    column: 'doing', empty: false, color: 'none', collapsed: false, limit: 0, composing: false, chained: false, editing: 'none',
    agent: false, send: fn(),
  },
  argTypes: {
    column: { control: 'inline-radio', options: ['maybe', 'doing', 'done', 'later'] },
    color: { control: 'select', options: ['none', 'yellow', 'orange', 'pink', 'purple', 'blue', 'green'] },
    editing: { control: 'inline-radio', options: ['none', 'name', 'limit'] },
  },
  render: ({ column, empty, color, collapsed, limit, composing, chained, editing, agent, send }, context) => {
    const { tasks } = shopOf(context)
    const all = lanes(tasks.board, tasks.notes)
    const index = all.findIndex((one) => one.column.id === column)
    const lane = all[index]
    if (lane == null) return <p>No such column</p>
    const shown = {
      column: { ...lane.column, color: color === 'none' ? null : color, collapsed, limit: limit === 0 ? null : limit },
      cards: empty ? [] : lane.cards,
    }
    const agentNotes = new Set(agent ? lane.cards.slice(0, 1).map((card) => card.id) : [])
    return (
      <div style={{ padding: 24, display: 'flex' }}>
        <Column lane={shown} at={{ index, count: all.length }} composer={composing ? { draftPriority: 'normal', chained } : null}
          editing={editing === 'none' ? null : editing} dragging={null} drag={{ over: null, offset: { x: 0, y: 0 } }}
          agentNotes={agentNotes} now={NOW} send={send} />
      </div>
    )
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

/** Cards, top first. */
export const Doing: Story = {}

/** Maybe, where new cards fall; it cannot be deleted. */
export const Maybe: Story = { args: { column: 'maybe' } }

/** A coloured column: a swatch by the name and a wash of the colour. */
export const Colored: Story = { args: { color: 'blue' } }

/** A limit of three: the count reads 4/3 when it is over. */
export const WithALimit: Story = { name: 'With a limit', args: { limit: 3 } }

/** Folded into a strip. */
export const Collapsed: Story = { args: { column: 'later', collapsed: true } }

/** No cards. */
export const Empty: Story = { args: { column: 'maybe', empty: true } }

/** The composer open at the top. */
export const Writing: Story = { args: { composing: true } }

/** After Shift+Enter: the card is added and the next one opens. */
export const NextCard: Story = { name: 'Next card', args: { composing: true, chained: true } }

/** Renaming the column. */
export const Renaming: Story = { args: { editing: 'name' } }

/** Setting the card limit. */
export const SettingTheLimit: Story = { name: 'Setting the limit', args: { editing: 'limit' } }

/** An agent is writing a card. */
export const AgentEditing: Story = { name: 'Agent editing', args: { agent: true } }
