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
