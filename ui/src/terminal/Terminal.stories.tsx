import type { Meta, StoryObj } from '@storybook/react-vite'
import { waitFor } from 'storybook/test'
import { createActor } from 'xstate'
import { TerminalNode } from '../board/components/TerminalNode'
import type { ComponentViewProps } from '../board/components/viewProps'
import type { BoardNode } from '../board/model'
import type { BoardReplicas } from '../board/replicas'
import { selectionMachine } from '../board/selection'
import '../board/board.css'
import { TerminalCoreContext } from './core'
import { fakeTerminalCore, type FakeTerminalOptions } from './fakeCore'
import { exited, fullScreen, running, stoppedByQuit } from './recordings'

const node = { id: 'node-terminal', kind: 'terminal', contentId: 'terminal-storefront', x: 0, y: 0, w: 656, h: 424, mode: 'minimized', z: 'a0', contentLoaded: true } as BoardNode

type Args = { options: FakeTerminalOptions; entered: boolean; selected: boolean }

/** The terminal node on its own, over a fake core that plays a recorded session. */
function Harness({ options, entered, selected }: Args) {
  const selection = createActor(selectionMachine).start()
  const props: ComponentViewProps = {
    node, selected, editing: entered, replicas: {} as BoardReplicas, selection, tags: [], boards: 1, allTags: [],
    style: { position: 'relative', width: node.w, height: node.h },
  }
  return (
    <TerminalCoreContext.Provider value={fakeTerminalCore(options)}>
      <div className="board" data-grid="off" style={{ padding: 24, minHeight: node.h + 48 }}>
        <TerminalNode {...props} />
      </div>
    </TerminalCoreContext.Provider>
  )
}

const meta = {
  title: 'Terminal/Terminal',
  component: Harness,
  args: { options: running(), entered: false, selected: false },
  parameters: { docs: { description: { component: 'A terminal on the board (#184): xterm.js over the core\'s PTY. These stories play recorded sessions on a fake core; there is no process. Click the screen to enter it, then ⌘Esc (Ctrl+Esc on Linux) leaves.' } } },
} satisfies Meta<typeof Harness>

export default meta
type Story = StoryObj<typeof meta>

/** The shell has never run: "Starting…" until the core answers. */
export const Starting: Story = { args: { options: { info: { state: 'new' }, startNever: true } } }

/** A recorded Claude Code session in the storefront folder. */
export const Running: Story = {}

/** Entered: the `accent` border and halo, the cursor blinks, every key goes to the program. */
export const Entered: Story = { args: { entered: true, selected: true } }

/** A full-screen program (vim) on the alternate screen. */
export const FullProgramScreen: Story = { args: { options: fullScreen() } }

/** The shell exited: the last screen stays, dimmed, under "Exited (code 1)" and Restart (#186). */
export const Exited: Story = { args: { options: exited() } }

/** Restart on an exited terminal: a new shell in the same folder replaces the old screen. */
export const Restarted: Story = {
  args: { options: exited() },
  play: async ({ canvasElement }) => {
    const restart = await waitFor(() => {
      const button = canvasElement.querySelector<HTMLButtonElement>('.node__terminal-status button')
      if (!button) throw new Error('no Restart yet')
      return button
    })
    restart.click()
  },
}

/** The core could not start the shell (the folder vanished); Try again starts it once more. */
export const FailedToStart: Story = { args: { options: { info: { state: 'new' }, startError: '/home/jun/code/storefront is not a folder on this machine' } } }

/** The app quit (or crashed) while Claude Code ran: the next launch shows the screen saved last, and Restart. */
export const StoppedByQuit: Story = { args: { options: stoppedByQuit() } }

/** A crash came before the first screen save: nothing to show but the strip. */
export const NoScreenSaved: Story = { args: { options: { ...stoppedByQuit(), screen: null } } }
