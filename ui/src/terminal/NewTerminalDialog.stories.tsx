import type { Meta, StoryObj } from '@storybook/react-vite'
import { createActor, waitFor, type ActorRefFrom } from 'xstate'
import { NewTerminalDialog } from './NewTerminalDialog'
import { newTerminalMachine, type NewTerminalCalls } from './newTerminal'
import '../board/board.css'

const STOREFRONT = '/home/jun/code/storefront'
const row = (folder: string) => ({ id: 'terminal-storefront', folder, title: 'storefront', cols: 80, rows: 24, state: 'new' as const })

/** The prompt opened from Jun's Checkout redesign board, driven to a state by `then`. */
async function prompt(create: NewTerminalCalls['create'], then?: (actor: ActorRefFrom<typeof newTerminalMachine>) => Promise<unknown>) {
  const actor = createActor(newTerminalMachine, { input: { calls: { defaults: () => Promise.resolve({ folder: STOREFRONT }), create } } }).start()
  actor.send({ type: 'OPEN', at: { x: 240, y: 160 } })
  await waitFor(actor, (state) => state.matches('asking'))
  await then?.(actor)
  return { actor }
}

const meta = {
  title: 'Terminal/New terminal',
  component: NewTerminalDialog,
  parameters: { docs: { description: { component: '"New terminal" (#182), from the Terminal tool or the board\'s right-click menu: the folder the shell starts in, the last terminal\'s by default.' } } },
  render: (_args, { loaded }) => (
    <div className="board" data-grid="off">
      <NewTerminalDialog actor={loaded.actor as ActorRefFrom<typeof newTerminalMachine>} />
    </div>
  ),
} satisfies Meta<typeof NewTerminalDialog>

export default meta
type Story = StoryObj<typeof meta>

const unused = {} as ActorRefFrom<typeof newTerminalMachine>

/** The last terminal's folder is filled in; Create starts nothing yet, it places the node. */
export const Asking: Story = { args: { actor: unused }, loaders: [() => prompt((folder) => Promise.resolve(row(folder)))] }

/** Creating the row: the field and Create wait. */
export const Creating: Story = {
  args: { actor: unused },
  loaders: [() => prompt(() => new Promise(() => undefined), async (actor) => actor.send({ type: 'SUBMIT' }))],
}

/** The core refused the folder: the reason shows under the field, which stays editable. */
export const FolderRefused: Story = {
  args: { actor: unused },
  loaders: [() => prompt(
    (folder) => Promise.reject(new Error(`${folder} is not a folder on this machine`)),
    async (actor) => {
      actor.send({ type: 'CHANGE', folder: '/home/jun/code/storefornt' })
      actor.send({ type: 'SUBMIT' })
      await waitFor(actor, (state) => state.matches('asking') && state.context.error !== '')
    },
  )],
}
