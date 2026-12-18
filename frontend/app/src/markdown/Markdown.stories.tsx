import type { NoteColor } from '@morgan/protocol'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'

import { NoteView } from '../board/NoteView'
import { withMarkdown } from '../stories/markdown'
import { staged } from '../stories/Stage'

/** Sample texts, as an agent or a person would write them in the shop. */
export const TEXTS = {
  markdown: [
    'Política de **devoluções**',
    'Troca em até **30 dias**, com nota fiscal.',
    '- [x] Revisar o texto com o jurídico',
    '- [ ] Publicar em `loja.com/devolucoes`',
    '',
    '| Motivo | Prazo |',
    '|---|---|',
    '| Defeito | 90 dias |',
    '| Arrependimento | 7 dias |',
    '',
    'Mais em https://loja.com/devolucoes',
  ].join('\n'),
  diagram: [
    'Fluxo de troca',
    '```mermaid',
    'flowchart LR',
    '  pedido[Pedido de troca] --> nota{Tem nota fiscal?}',
    '  nota -- sim --> coleta[Agendar coleta]',
    '  nota -- não --> atendimento[Falar com o atendimento]',
    '  coleta --> envio[Enviar o novo produto]',
    '```',
  ].join('\n'),
  sequence: [
    'Pagamento do pedido',
    '```mermaid',
    'sequenceDiagram',
    '  Cliente->>Loja: Fecha o pedido',
    '  Loja->>Gateway: Cobra o cartão',
    '  Gateway-->>Loja: Aprovado',
    '  Loja-->>Cliente: Confirmação por e-mail',
    '```',
  ].join('\n'),
  math: ['Margem da liquidação', '```math', 'm = \\frac{p - c}{p}', '```', 'Com 40% de desconto, a margem cai para 12%.'].join('\n'),
  badDiagram: ['Fluxo de troca', '```mermaid', 'flowchart LR', '  pedido --> ', '```'].join('\n'),
  badMath: ['Margem', '```math', 'm = \\frac{p - c}{p', '```'].join('\n'),
}

type Which = keyof typeof TEXTS

interface Args {
  which: Which
  color: NoteColor
  editing: boolean
  member: boolean
  onType: (text: string) => void
  onFinish: () => void
}

const meta = {
  title: 'Whiteboard/Nota em Markdown',
  parameters: {
    docs: {
      description: {
        component: 'A note drawn as Markdown: the first line the title, ```mermaid blocks as diagrams (up to 560 px tall, then Ampliar), ```math blocks as equations. The text stays plain; writing shows the source in place.',
      },
    },
  },
  decorators: [withMarkdown, staged(640)],
  args: { which: 'markdown', color: 'yellow', editing: false, member: false, onType: fn(), onFinish: fn() },
  argTypes: { which: { control: 'select', options: Object.keys(TEXTS) } },
  render: ({ which, color, editing, member, onType, onFinish }) => {
    const note = { id: which, text: TEXTS[which], color, x: 48, y: 48, w: member ? 200 : 300, h: 64 }
    return (
      <div className="board-world">
        <NoteView note={note} selected={editing} editing={editing ? note.text : null} measure={() => undefined}
          member={member ? { name: 'etapa', stripe: 'blue', fill: color } : undefined} onType={onType} onFinish={onFinish} />
      </div>
    )
  },
} satisfies Meta<Args>

export default meta
type Story = StoryObj<typeof meta>

/** Bold, code, a checklist (drawn, not clickable), a table and a link. */
export const Markdown: Story = {}

/** A flowchart in the note's colours; hover shows Ampliar. */
export const Diagrama: Story = { args: { which: 'diagram', color: 'blue' } }

/** A sequence diagram. */
export const Sequencia: Story = { name: 'Sequência', args: { which: 'sequence', color: 'green' } }

/** An equation in a ```math block, then text. */
export const Equacao: Story = { name: 'Equation', args: { which: 'math', color: 'pink' } }

/** A diagram with a mistake: the message, then the source with the line marked. */
export const DiagramaComErro: Story = { name: 'Diagrama com erro', args: { which: 'badDiagram' } }

/** An equation with a missing brace. */
export const EquacaoComErro: Story = { name: 'Equação com erro', args: { which: 'badMath' } }

/** Writing: the source in place, no preview. */
export const Escrevendo: Story = { args: { which: 'diagram', editing: true } }

/** A member of a diagram: inline marks only, a chip for the block. */
export const Membro: Story = { args: { which: 'sequence', member: true } }
