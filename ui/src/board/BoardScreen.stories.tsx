import type { Meta, StoryObj } from '@storybook/react-vite'
import { seedFakeContents, type StoredOp } from '../stories/fakeTransport'
import { A } from './automerge'
import { toBase64 } from './base64'
import { SAMPLE_BOARD_ID, sampleBoard, sampleRecords } from '../stories/sampleBoard'
import { BoardScreen } from './BoardScreen'
import type { OpenBoard } from './openBoard'

const MINUTE = 60_000
const today = (hours: number, minutes: number) => new Date().setHours(hours, minutes, 0, 0)
const yesterday = (hours: number, minutes: number) => today(hours, minutes) - 24 * 60 * MINUTE

/** One op of the sample history; `prev` is what the sample board held before. */
function op(seq: number, batch: { id: string; message: string | null; ts: number }, recordId: string, set: Record<string, unknown>, prev: Record<string, unknown>): StoredOp {
  return { boardId: SAMPLE_BOARD_ID, seq, recordId, recordType: 'node', set, prev, batchId: batch.id, actor: batch.message ? 'agent' : 'person', message: batch.message, ts: batch.ts }
}

/**
 * The launch board's history: Claude Code nudged a note yesterday, the Librarian session removed the
 * courier question this morning, and Maya moved the returns policy and the stock note after.
 */
function sampleHistory(): StoredOp[] {
  const claude = { id: 'batch-claude', message: 'mcp:claude-code', ts: yesterday(16, 40) }
  const librarian = { id: 'batch-librarian', message: 'session:s-librarian turn:1', ts: today(9, 12) }
  const maya = { id: 'batch-maya', message: null, ts: today(10, 5) }
  return [
    op(2, claude, 'node-n-todo', { x: 1060 }, { x: 1010 }),
    op(3, librarian, 'node-n-open', { archived_at: librarian.ts }, { archived_at: null }),
    op(4, maya, 'node-c-returns', { x: 760, y: 60 }, { x: 700, y: 120 }),
    op(5, maya, 'node-n-todo', { x: 1080, y: 400 }, { x: 1060, y: 420 }),
  ]
}

const historyCore = {
  boardRecords: { [SAMPLE_BOARD_ID]: sampleRecords() },
  boardOps: sampleHistory(),
  sessions: [{ id: 's-librarian', title: 'Librarian', state: 'idle' as const }],
}

/** The sample board as it stands after its history, as the app opens it. */
async function boardAfterHistory(): Promise<OpenBoard> {
  const board = await sampleBoard()
  const ops = sampleHistory().map(({ boardId: _board, ...rest }) => rest)
  board.scene.applyRemote(ops, ops.at(-1)?.seq ?? 0)
  // A version opens with the docs the core sends, as the app's does.
  seedFakeContents(Object.fromEntries([...board.replicas.snapshot().contents].map(([id, doc]) => [id, toBase64(A.save(doc))])))
  return board
}

const meta = {
  title: 'Board/History',
  component: BoardScreen,
  parameters: {
    core: historyCore,
    docs: { description: { component: 'A board with its History (#154): the chip after the title lists each batch newest first; picking one shows the board as it was, read-only, with a "Viewing" bar to go back to now or restore it.' } },
  },
  loaders: [async () => ({ board: await boardAfterHistory() })],
  render: (args, { loaded }) => <BoardScreen {...args} board={loaded.board as OpenBoard} />,
} satisfies Meta<typeof BoardScreen>

export default meta
type Story = StoryObj<typeof meta>

const unused = {} as OpenBoard

/** Waits for an element the screen renders. */
async function element(root: HTMLElement, selector: string, text?: string): Promise<HTMLElement> {
  for (let tries = 0; tries < 100; tries++) {
    const found = [...root.querySelectorAll<HTMLElement>(selector)].find((candidate) => text === undefined || candidate.textContent?.includes(text))
    if (found) return found
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`${selector} ${text ?? ''} did not render`)
}

const openHistory = async (canvasElement: HTMLElement) => (await element(canvasElement, '.board__history-chip')).click()
const pick = async (canvasElement: HTMLElement, text: string) => (await element(canvasElement, '.board-history li button', text)).click()

/** The live board with the History chip after its title, closed. */
export const Closed: Story = { args: { board: unused } }

/** History open: today's and yesterday's batches, each with its writer, what it did and when. */
export const Open: Story = {
  args: { board: unused },
  play: async ({ canvasElement }) => {
    await openHistory(canvasElement)
    await element(canvasElement, '.board-history', 'Librarian removed 1 item')
  },
}

/** No batches yet (a board written before the op log, in the fake core). */
export const Empty: Story = {
  args: { board: unused },
  parameters: { core: { ...historyCore, boardOps: [] } },
  play: async ({ canvasElement }) => {
    await openHistory(canvasElement)
    await element(canvasElement, '.board-history__empty')
  },
}

/**
 * Viewing the board as it was after Claude Code's batch yesterday: the courier question is back and
 * the returns policy is where it was. Read-only: pan and zoom work, nothing can be moved or edited.
 */
export const Viewing: Story = {
  args: { board: unused },
  play: async ({ canvasElement }) => {
    await openHistory(canvasElement)
    await pick(canvasElement, 'Claude Code moved 1 item')
    await element(canvasElement, '.board-version', 'Viewing Yesterday')
  },
}

/** After "Restore this version": back on the live board, the restore listed first, with Undo restore. */
export const Restored: Story = {
  args: { board: unused },
  play: async ({ canvasElement }) => {
    await openHistory(canvasElement)
    await pick(canvasElement, 'Claude Code moved 1 item')
    ;(await element(canvasElement, '.board-version__restore')).click()
    await element(canvasElement, '.board-history__restored')
  },
}
