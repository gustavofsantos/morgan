import type { Meta, StoryObj } from '@storybook/react-vite'
import { fromPromise } from 'xstate'
import { expect, userEvent, within } from 'storybook/test'
import '../board/board.css'
import { CopyLinkButton } from './CopyLinkButton'
import { copyLinkMachine } from './copyLinkMachine'

const copy = (result: () => Promise<void>) => fromPromise<void, { docId: string }>(result)
const succeeds = copyLinkMachine.provide({ actors: { copy: copy(async () => undefined) } })
const refuses = copyLinkMachine.provide({ actors: { copy: copy(async () => { throw new Error('denied') }) } })

const meta = {
  title: 'Doc/CopyLinkButton',
  component: CopyLinkButton,
  parameters: { docs: { description: { component: 'In the focus panel header. Copies `morgan://doc/<id>` so a person can paste it to an agent, which reads the doc with `doc.read`. Says Copied (or Couldn\'t copy) for 1.6 s, then shows its icon again.' } } },
  decorators: [(Story) => <div className="focus-panel__header" style={{ width: 360, background: 'white' }}><Story /></div>],
  args: { docId: 'launch-checklist', machine: succeeds },
} satisfies Meta<typeof CopyLinkButton>

export default meta
type Story = StoryObj<typeof meta>

export const Idle: Story = {}

export const Copied: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Copy link' }))
    await expect(await canvas.findByText('Copied')).toBeTruthy()
  },
}

/** The clipboard refused (no permission, or no clipboard in this WebView). */
export const CouldNotCopy: Story = {
  args: { machine: refuses },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Copy link' }))
    await expect(await canvas.findByText("Couldn't copy")).toBeTruthy()
  },
}
