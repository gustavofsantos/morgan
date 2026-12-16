import type { Note, NoteColor } from '@morgan/protocol'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { shopOf } from '../stories/shop'
import { staged } from '../stories/Stage'
import { NOTE_COLORS } from './colors'
import { NoteView } from './NoteView'

type Which = 'policy' | 'stock' | 'banner' | 'agent'

interface Args {
  /** Which of the sample's notes. */
  which: Which
  color: NoteColor | null
  /** Replaces the note's text. */
  text: string | null
  selected: boolean
  /** Open for writing. */
  editing: boolean
  draft: boolean
  agent: boolean
  pulse: boolean
  onType: (text: string) => void
  onFinish: () => void
}

/** Where the note sits in the story, whatever its place on its board. */
const placed = (note: Note, args: Args) => ({
  ...note, x: 48, y: 64, text: args.text ?? note.text, color: args.color ?? note.color,
})

const meta = {
  title: 'Whiteboard/Nota',
  parameters: { docs: { description: { component: 'A whiteboard note: plain text drawn as Markdown, seven colours, 260 px wide, growing up to 320 px (560 px with a diagram) and then scrolling.' } } },
  decorators: [staged(420)],
  args: {
    which: 'policy', color: null, text: null, selected: false, editing: false, draft: false, agent: false, pulse: false,
    onType: fn(), onFinish: fn(),
  },
  argTypes: {
    which: { control: 'inline-radio', options: ['policy', 'stock', 'banner', 'agent'] },
    color: { control: 'select', options: [null, ...NOTE_COLORS.map((color) => color.id)] },
  },
  render: (args, context) => {
    const note = placed(shopOf(context).sample.notes[args.which], args)
    return (
      <div className="board-world">
        <NoteView note={note} selected={args.selected} editing={args.editing ? note.text : null} draft={args.draft}
          agent={args.agent} pulse={args.pulse} measure={() => undefined} onType={args.onType} onFinish={args.onFinish} />
      </div>
    )
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

/** One line of text. */
export const UmaLinha: Story = { name: 'Uma linha', args: { which: 'stock' } }

/** Several lines: the first reads as the title, 6 px between lines, as before Markdown. */
export const VariasLinhas: Story = { name: 'Várias linhas' }

/** Selected: the blue ring and the four handles that draw a line. */
export const Selecionada: Story = { args: { selected: true } }

/** Open for writing, with the same height as when read. */
export const Escrevendo: Story = { args: { selected: true, editing: true } }

/** A new note, not stored until it has text: no resize grip. */
export const Nova: Story = { args: { selected: true, editing: true, draft: true, text: '' } }

/** An agent is writing it now. */
export const AgenteEditando: Story = { name: 'Agente editando', args: { which: 'agent', agent: true } }

/** ⌘K just brought the camera here. */
export const Encontrada: Story = { args: { pulse: true } }

/** Past 320 px of text the note scrolls. */
export const TextoLongo: Story = {
  name: 'Texto longo',
  args: {
    text: ['Política de devoluções', ...Array.from({ length: 18 }, (_, at) => `Regra ${at + 1}: troca em até 30 dias, com nota fiscal e etiqueta.`)].join('\n'),
  },
}

/** The seven colours, in the order of the colour bar; Grafite is the light grey. */
export const Cores: Story = {
  render: (_args, context) => {
    const note = shopOf(context).sample.notes.stock
    return (
      <div className="board-world">
        {NOTE_COLORS.map((color, at) => (
          <NoteView key={color.id} note={{ ...note, id: color.id, text: color.name, color: color.id, x: 48 + (at % 4) * 290, y: 48 + Math.floor(at / 4) * 110 }}
            selected={false} editing={null} measure={() => undefined} onType={fn()} onFinish={fn()} />
        ))}
      </div>
    )
  },
}
