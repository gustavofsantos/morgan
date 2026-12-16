import type { Morgan } from '@morgan/client'
import type { Board, BoardContent } from '@morgan/protocol'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { action } from 'storybook/actions'
import { fireEvent, fn, userEvent, within } from 'storybook/test'

import { childOf } from '../stories/harness'
import { shopOf } from '../stories/shop'
import { staged } from '../stories/Stage'
import { whiteboardMachine } from './machine'
import type { WhiteboardEvent } from './types'
import { Whiteboard } from './Whiteboard'

interface Alone {
  morgan: Morgan
  content: BoardContent
  taskboards: Board[]
  agentNotes: ReadonlySet<string>
  /** Sent to the machine once the content is in, such as a zoom. */
  events: WhiteboardEvent[]
}

/** The whiteboard machine with its content, under a stand-in for the app that logs what it asks. */
function WhiteboardAlone({ morgan, content, taskboards, agentNotes, events }: Alone) {
  const [actor] = useState(() => {
    const viewport = { w: globalThis.innerWidth, h: globalThis.innerHeight }
    const child = childOf(whiteboardMachine, { morgan, boardId: content.board.id, viewport, camera: null }, action('app'))
    child.send({ type: 'content', content })
    for (const event of events) child.send(event)
    return child
  })
  return <Whiteboard actor={actor} agentNotes={agentNotes} taskboards={taskboards} onFind={fn()} onSend={fn()} />
}

interface Args {
  board: 'summer' | 'returns'
  /** A whiteboard with nothing on it. */
  empty: boolean
  /** An agent is writing the note it made. */
  agent: boolean
  zoom: number
}

const meta = {
  title: 'Whiteboard/Whiteboard',
  parameters: { docs: { description: { component: 'The whiteboard with its real machine over the sample shop, alone; what it asks of the app shows in Actions.' } } },
  decorators: [staged(560)],
  args: { board: 'summer', empty: false, agent: false, zoom: 1 },
  argTypes: {
    board: { control: 'inline-radio', options: ['summer', 'returns'] },
    zoom: { control: { type: 'range', min: 0.25, max: 2, step: 0.25 } },
  },
  render: ({ board, empty, agent, zoom }, context) => {
    const shop = shopOf(context)
    const full = shop[board]
    const content = empty ? { ...full, notes: [], lines: [] } : full
    const taskboards = shop.boards.filter((one) => one.layout === 'taskboard')
    const agentNotes = new Set(agent ? [shop.sample.notes.agent.id] : [])
    const events: WhiteboardEvent[] = zoom === 1 ? [] : [{ type: 'zoom', by: zoom }]
    return <WhiteboardAlone key={`${board}${String(empty)}${zoom}`} morgan={shop.morgan} content={content} taskboards={taskboards} agentNotes={agentNotes} events={events} />
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

/** The dotted wall with notes of every colour and the lines between them, centred on the notes. */
export const ComNotas: Story = { name: 'Com notas' }

/** Nothing yet: how to start. */
export const Vazio: Story = { args: { empty: true } }

/** "Agente editando" on the note an agent is writing. */
export const AgenteEditando: Story = { name: 'Agente editando', args: { agent: true } }

/** Zoomed out: the dots double their pitch so they stay 14 px apart. */
export const Afastado: Story = { args: { zoom: 0.5 } }

/** A click selects a note: the ring, the handles and the colour bar. */
export const NotaSelecionada: Story = {
  name: 'Nota selecionada',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByText('Confirmar estoque das bermudas'))
    await within(canvasElement).findByRole('toolbar', { name: 'Cor da nota' })
  },
}

/** "+ Nota" opens a new note for writing in the middle of the view. */
export const NovaNota: Story = {
  name: 'Nova nota',
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: '+ Nota' }))
    await within(canvasElement).findByLabelText('Texto da nota')
  },
}

/** Resizing a note: its width snaps to the other notes' 260 px, and a measure marks the matching sides. */
export const RedimensionarComEncaixe: Story = {
  name: 'Redimensionar com encaixe',
  play: async ({ canvasElement }) => {
    const note = (await within(canvasElement).findByText('Confirmar estoque das bermudas')).closest('.note') as HTMLElement
    const corner = note.querySelector('.note-resize') as HTMLElement
    const board = canvasElement.querySelector('.board') as HTMLElement
    const { right, bottom } = corner.getBoundingClientRect()
    await fireEvent.pointerDown(corner, { clientX: right, clientY: bottom, button: 0 })
    await fireEvent.pointerMove(board, { clientX: right + 4, clientY: bottom + 40 })
    await within(canvasElement).findByTestId('snap-guides')
  },
}
