import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { QuitDialog } from './QuitDialog'
import type { QuitHold } from './quitGuard'
import './session.css'
import '../settings/settings.css'

/** Jun's terminals in the storefront and checkout folders, running programs a quit would stop. */
const CLAUDE = { id: 'terminal-storefront', title: 'storefront', program: 'claude' }
const VIM = { id: 'terminal-checkout', title: 'checkout', program: 'vim' }

/** The shell holds a quit back and reports the running sessions and busy terminals; a story plays the shell. */
const held = (runs: number, quit: () => Promise<unknown> = () => new Promise(() => undefined), terminals: QuitHold['terminals'] = []) => ({
  listen: (handler: (held: QuitHold) => void) => { queueMicrotask(() => handler({ runs, terminals })); return () => {} },
  quit,
})
const never = () => new Promise(() => undefined)

const meta = {
  title: 'Session/QuitDialog',
  component: QuitDialog,
  parameters: { docs: { description: { component: 'Asks before quitting while a session runs or a terminal runs a program other than its shell (#186). Terminals at a prompt stop without asking. Nothing resumes by itself afterwards.' } } },
} satisfies Meta<typeof QuitDialog>

export default meta
type Story = StoryObj<typeof meta>

export const OneSession: Story = { args: { input: held(1) } }
export const SeveralSessions: Story = { args: { input: held(3) } }
export const QuitFailed: Story = { args: { input: held(1, fn(() => Promise.reject('Morgan could not stop the session.'))) }, play: async ({ canvasElement }) => { (canvasElement.ownerDocument.querySelector<HTMLButtonElement>('.connection-primary'))?.click() } }
/** Claude Code runs in a terminal: the quit stops it; the terminal keeps its last screen. */
export const TerminalProgram: Story = { args: { input: held(0, never, [CLAUDE]) } }
/** A session and two terminal programs at once. */
export const SessionsAndTerminals: Story = { args: { input: held(1, never, [CLAUDE, VIM]) } }
