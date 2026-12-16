import type { Note } from '@morgan/protocol'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { TEXTS } from '../markdown/Markdown.stories'
import { shopOf } from '../stories/shop'
import { Card } from './Card'
import type { TaskboardEvent } from './types'

type Which = 'photos' | 'texts' | 'sent' | 'untitled'

interface Args {
  which: Which
  agent: boolean
  dragging: boolean
  send: (event: TaskboardEvent) => void
}

const pick = (cards: Note[], which: Which, summer: string): Note => {
  if (which === 'sent') return cards.find((card) => card.originBoardId === summer) as Note
  const photos = cards.find((card) => card.text.startsWith('Fotos')) as Note
  if (which === 'untitled') return { ...photos, text: '' }
  return which === 'photos' ? photos : cards.find((card) => card.text.startsWith('Texto das')) as Note
}

const meta = {
  title: 'Taskboard/Cartão',
  parameters: { docs: { description: { component: 'A note in a column: its first line as the title, then the start of the rest. Click opens it; drag moves it.' } } },
  args: { which: 'photos', agent: false, dragging: false, send: fn() },
  argTypes: { which: { control: 'inline-radio', options: ['photos', 'texts', 'sent', 'untitled'] } },
  render: ({ which, ...args }, context) => {
    const { tasks, sample } = shopOf(context)
    const card = pick(tasks.notes, which, sample.summer.id)
    const origin = card.originBoardId == null ? undefined : sample.summer.title
    return <div className="column" style={{ margin: 24 }}><Card {...args} card={card} origin={origin} /></div>
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

/** A title and the rest of the text under it. */
export const ComTexto: Story = { name: 'Com texto' }

/** Only a title. */
export const SoTitulo: Story = { name: 'Só título', args: { which: 'texts' } }

/** Sent from a whiteboard: it names where it came from. */
export const VeioDeUmWhiteboard: Story = { name: 'Veio de um whiteboard', args: { which: 'sent' } }

/** No text yet. */
export const SemTitulo: Story = { name: 'Sem título', args: { which: 'untitled' } }

/** An agent is writing it. */
export const AgenteEditando: Story = { name: 'Agente editando', args: { agent: true } }

/** Being dragged to another place. */
export const Arrastando: Story = { args: { dragging: true } }

/** Markdown in a closed card: the inline marks, and a chip for the diagram. */
export const ComMarkdown: Story = {
  name: 'Com Markdown',
  render: (args, context) => {
    const card = { ...shopOf(context).tasks.notes[0], text: TEXTS.diagram.replace('Fluxo de troca', 'Fluxo de troca\nRevisar com **o atendimento** até `sexta`') }
    return <div className="column" style={{ margin: 24 }}><Card agent={args.agent} dragging={args.dragging} send={args.send} card={card} origin={undefined} /></div>
  },
}
