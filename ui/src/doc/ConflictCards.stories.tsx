import type { Meta, StoryObj } from '@storybook/react-vite'
import '../board/board.css'
import type { BlockConflict } from '../session/changesCore'
import { ConflictCards } from './ConflictCards'
import type { ConflictApi } from './conflicts'

const conflict = (over: Partial<BlockConflict> = {}): BlockConflict => ({
  id: 'b1@abc', doc_id: 'launch-checklist', block_id: 'b1', session_id: 's1', writer: 'Ledger retry',
  before: 'Order stock for the 12 sale SKUs', agent: 'Order 40 units for the 12 sale SKUs', person: 'Order stock for the 12 sale SKUs now',
  current: 'Order 40 units for the 12 sale SKUs', detected_at: Date.now(), ...over,
})

/** The core, played by a list the stories hand in: resolving a card removes it, like the real one. */
const api = (initial: BlockConflict[]): ConflictApi => {
  let list = initial
  const resolve = async (_doc: string, id: string) => { list = list.filter((c) => c.id !== id) }
  return { read: async () => list, keepBoth: resolve, dismiss: resolve, send: async () => null }
}

const meta = {
  title: 'Doc/ConflictCards',
  component: ConflictCards,
  parameters: { docs: { description: { component: 'Shown above a document\'s editor when a person and an agent changed the same block within 40 s. Compare shows the versions; Keep both keeps the person\'s block and adds the agent\'s below it; Ask to merge sends the agent its session a message. The person keeps typing: the card never blocks the editor.' } } },
  decorators: [(Story) => <div style={{ width: 460, padding: 12, background: '#fafaf8' }}><Story /></div>],
} satisfies Meta<typeof ConflictCards>

export default meta
type Story = StoryObj<typeof meta>

export const OneConflict: Story = { args: { docId: 'launch-checklist', api: api([conflict()]) } }

export const TwoConflicts: Story = {
  args: { docId: 'launch-checklist', api: api([conflict(), conflict({ id: 'b2@def', block_id: 'b2', writer: 'Stock check', before: 'Email partners', agent: 'Email the 4 partners', person: 'Email partners today', current: 'Email the 4 partners today' })]) },
}

/** The agent came through `morgan mcp`: there is no session to ask, so Ask to merge is off and says why. */
export const NoSessionToAsk: Story = { args: { docId: 'launch-checklist', api: api([conflict({ session_id: null, writer: 'Agent' })]) } }

/** A very long block never widens the card. */
export const LongText: Story = {
  args: { docId: 'launch-checklist', api: api([conflict({ agent: 'word '.repeat(120), person: 'other '.repeat(120), current: 'word '.repeat(120) })]) },
}
