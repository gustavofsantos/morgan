import type { Meta, StoryObj } from '@storybook/react-vite'
import { sampleBoard } from '../stories/sampleBoard'
import type { BoardReplicas } from './replicas'
import { Board } from './Board'

const meta = {
  title: 'Board/Board',
  component: Board,
  parameters: { docs: { description: { component: 'The whole canvas: toolbar, nodes, connections and focus panel. Edits stay in the browser; nothing is saved.' } } },
  loaders: [async () => ({ replicas: await sampleBoard() })],
  render: (args, { loaded }) => <Board {...args} replicas={loaded.replicas as BoardReplicas} />,
} satisfies Meta<typeof Board>

export default meta
type Story = StoryObj<typeof meta>

const unused = {} as BoardReplicas

/** Two documents and two notes, connected. Try V / H / D / C / N, wheel to zoom, Enter on a document. */
export const Default: Story = { args: { replicas: unused, onGoHome: () => undefined } }

/** The dot grid turned off, as the `canvas.grid` setting does. */
export const NoGrid: Story = { args: { replicas: unused, grid: false } }

/** The notice Home shows when a board could not be opened. */
export const WithNotice: Story = { args: { replicas: unused, notice: 'That board is no longer available.' } }

/**
 * An agent session is writing to the launch checklist (its block is outlined and labelled) and to the
 * returns policy (the node shows "Ledger retry editing"), and a person and the agent changed one
 * block within 40 s, so the checklist shows its conflict card above the editor.
 */
export const AgentWriting: Story = {
  args: { replicas: unused },
  parameters: {
    core: {
      writers: [
        { session_id: 's1', doc_id: 'c-launch', target_id: 'c-launch-b1', writer_name: 'Ledger retry' },
        { session_id: 's1', doc_id: 'c-returns', target_id: 'c-returns-b0', writer_name: 'Ledger retry' },
      ],
      conflicts: [{
        id: 'c-launch-b2@abc', doc_id: 'c-launch', block_id: 'c-launch-b2', session_id: 's1', writer: 'Ledger retry',
        before: 'The free shipping banner is live by Friday at 9:00.', agent: 'The free shipping banner is live by Thursday at 17:00.',
        person: 'The free shipping banner is live by Friday at 9:00, Maya signs off.', current: 'The free shipping banner is live by Thursday at 17:00, Maya signs off.', detected_at: Date.now(),
      }],
    },
  },
}

/** Two session nodes show the resting Fold and its live surface deformation. */
export const AgentOrbs: Story = {
  args: { replicas: unused },
  loaders: [async () => {
    const replicas = await sampleBoard({ includeContent: false })
    replicas.createSessionNode('stock-check', 220, 200)
    replicas.createSessionNode('product-copy', 410, 200)
    return { replicas }
  }],
  parameters: {
    core: {
      sessions: [
        { id: 'stock-check', title: 'Stock check', state: 'running' },
        { id: 'product-copy', title: 'Product copy', state: 'idle' },
      ],
    },
  },
}

/** Waits for an element the board renders after its replicas load. */
async function element(root: HTMLElement, selector: string): Promise<HTMLElement> {
  for (let tries = 0; tries < 100; tries++) {
    const found = root.querySelector<HTMLElement>(selector)
    if (found) return found
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`${selector} did not render`)
}

/**
 * The launch checklist is open in focus while an agent session writes to its second block: the
 * block in the open editor is outlined, tinted and labelled "Ledger retry editing", and the person's
 * caret and typing are untouched. No conflict: nobody else changed that block.
 */
export const AgentWritingOpenDoc: Story = {
  args: { replicas: unused },
  parameters: {
    core: { writers: [{ session_id: 's1', doc_id: 'c-launch', target_id: 'c-launch-b1', writer_name: 'Ledger retry' }] },
  },
  play: async ({ canvasElement }) => {
    const header = await element(canvasElement, '[data-node-id="node-c-launch"] .node__header')
    header.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }))
    await element(canvasElement.ownerDocument.body, '.focus-panel .pm-agent-block')
  },
}
