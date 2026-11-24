import type { Meta, StoryObj } from '@storybook/react-vite'
import { createActor } from 'xstate'
import '../board/board.css'
import type { TerminalProgram } from './core'
import { RemoveTerminalDialog } from './RemoveTerminalDialog'
import { removeTerminalMachine } from './removeTerminal'

/** Jun's terminals: Claude Code in storefront, vim in checkout. */
const CLAUDE: TerminalProgram = { id: 'terminal-storefront', title: 'storefront', program: 'claude' }
const VIM: TerminalProgram = { id: 'terminal-checkout', title: 'checkout', program: 'vim' }

/** The machine already asking, as after Delete on busy terminals. */
function asking(busy: TerminalProgram[]) {
  const calls = { programs: () => Promise.resolve(busy), stop: () => Promise.resolve() }
  const actor = createActor(removeTerminalMachine, { input: { calls } }).start()
  actor.send({ type: 'REMOVE', removal: { nodeIds: busy.map((terminal) => terminal.id), connectionIds: [] }, terminals: busy.map((terminal) => terminal.id) })
  return actor
}

function Harness({ busy }: { busy: TerminalProgram[] }) {
  return (
    <div className="board" style={{ position: 'relative', height: 360 }}>
      <RemoveTerminalDialog actor={asking(busy)} />
    </div>
  )
}

const meta = {
  title: 'Terminal/RemoveTerminalDialog',
  component: Harness,
  parameters: { docs: { description: { component: 'Asked before removing a terminal that runs a program other than its shell (#186). A terminal at its prompt is removed and stopped without asking. Removing is undoable; the program is not.' } } },
} satisfies Meta<typeof Harness>

export default meta
type Story = StoryObj<typeof meta>

/** Delete on a terminal running Claude Code. */
export const OneProgram: Story = { args: { busy: [CLAUDE] } }

/** Two busy terminals removed together. */
export const SeveralPrograms: Story = { args: { busy: [CLAUDE, VIM] } }
