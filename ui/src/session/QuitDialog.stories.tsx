import type { Meta, StoryObj } from '@storybook/react-vite'
import { fn } from 'storybook/test'
import { QuitDialog } from './QuitDialog'
import './session.css'
import '../settings/settings.css'

/** The shell holds a quit back and reports how many sessions run; a story plays the shell. */
const held = (running: number, quit: () => Promise<unknown> = () => new Promise(() => undefined)) => ({
  listen: (handler: (running: number) => void) => { queueMicrotask(() => handler(running)); return () => {} },
  quit,
})

const meta = {
  title: 'Session/QuitDialog',
  component: QuitDialog,
  parameters: { docs: { description: { component: 'Asks before quitting while a session runs. Nothing resumes by itself afterwards.' } } },
} satisfies Meta<typeof QuitDialog>

export default meta
type Story = StoryObj<typeof meta>

export const OneSession: Story = { args: { input: held(1) } }
export const SeveralSessions: Story = { args: { input: held(3) } }
export const QuitFailed: Story = { args: { input: held(1, fn(() => Promise.reject('Morgan could not stop the session.'))) }, play: async ({ canvasElement }) => { (canvasElement.ownerDocument.querySelector<HTMLButtonElement>('.connection-primary'))?.click() } }
