import type { Meta, StoryObj } from '@storybook/react-vite'
import type { ReactElement } from 'react'
import { TerminalCoreContext } from '../terminal/core'
import { fakeTerminalCore } from '../terminal/fakeCore'
import { running } from '../terminal/recordings'
import { sampleBoard } from '../stories/sampleBoard'
import { createPointerNode } from './boardEdits'
import { stackKey } from './model'
import type { OpenBoard } from './openBoard'
import { Board } from './Board'
import { addThread, noteDraft } from './threads'
import { rememberLeftView } from './viewport'

const meta = {
  title: 'Board/Board',
  component: Board,
  parameters: { docs: { description: { component: 'The whole canvas: toolbar, nodes, connections and focus panel. Board edits go to the in-memory fake core; nothing is saved to disk.' } } },
  loaders: [async () => ({ board: await sampleBoard() })],
  render: (args, { loaded }) => <Board {...args} board={loaded.board as OpenBoard} />,
} satisfies Meta<typeof Board>

export default meta
type Story = StoryObj<typeof meta>

const unused = {} as OpenBoard

/** Two documents and two notes, connected. Try V / H / D / C / N, wheel to zoom, Enter on a document. */
export const Default: Story = { args: { board: unused, onGoHome: () => undefined } }

/** The dot grid turned off, as the `canvas.grid` setting does. */
export const NoGrid: Story = { args: { board: unused, grid: false } }

/** The notice Home shows when a board could not be opened. */
export const WithNotice: Story = { args: { board: unused, notice: 'That board is no longer available.' } }

/**
 * An agent session is writing to the launch checklist (its block is outlined and labelled) and to the
 * returns policy (the node shows "Ledger retry editing"), and a person and the agent changed one
 * block within 40 s, so the checklist shows its conflict card above the editor.
 */
export const AgentWriting: Story = {
  args: { board: unused },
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

/**
 * Zoomed out below the level-of-detail scale (#151): no component is mounted in the DOM; the canvas
 * draws every document, note and connection as a preview. Zoom in past 50% and they become live again.
 */
export const ZoomedOut: Story = {
  args: { board: unused },
  loaders: [async () => {
    const board = await sampleBoard()
    rememberLeftView(board.id, { x: 260, y: 220, scale: 0.3 })
    return { board }
  }],
}

/** Two session nodes show the resting Fold and its live surface deformation. */
export const AgentOrbs: Story = {
  args: { board: unused },
  loaders: [async () => {
    const board = await sampleBoard({ includeContent: false })
    createPointerNode(board, { kind: 'session', id: 'stock-check' }, { x: 220, y: 200 })
    createPointerNode(board, { kind: 'session', id: 'product-copy' }, { x: 410, y: 200 })
    return { board }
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

/** Waits for an element the board renders after it opens. */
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
  args: { board: unused },
  parameters: {
    core: { writers: [{ session_id: 's1', doc_id: 'c-launch', target_id: 'c-launch-b1', writer_name: 'Ledger retry' }] },
  },
  play: async ({ canvasElement }) => {
    const header = await element(canvasElement, '[data-node-id="node-c-launch"] .node__header')
    header.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }))
    await element(canvasElement.ownerDocument.body, '.focus-panel .pm-agent-block')
  },
}

/**
 * The Comment tool on a note: click the Comment tool, then a note. A popover opens beside the note,
 * on a draft comment, and follows it while the board pans and zooms; the thread is kept in the note.
 */
export const NoteComment: Story = {
  args: { board: unused },
  play: async ({ canvasElement }) => {
    const body = canvasElement.ownerDocument.body
    const tool = await element(body, '[aria-label="Canvas tools"] button[aria-label^="Comment"]')
    tool.click()
    const note = await element(canvasElement, '[data-node-id="node-n-open"]')
    note.click()
    await element(body, '.note-popover textarea')
  },
}

/** A note with an open comment shows a count marker bottom-right; click it to open its popover. */
export const NoteWithComments: Story = {
  args: { board: unused },
  play: async ({ canvasElement, loaded }) => {
    const board = loaded.board as OpenBoard
    board.replicas.changeContent('n-open', (doc) => {
      addThread(doc, { document: 'n-open' }, noteDraft('n-open', 'Ask Priya').context, 'Priya: yes, from the Dublin warehouse.')
    })
    const marker = await element(canvasElement, '[data-node-id="node-n-open"] .node__comments')
    marker.click()
    await element(canvasElement.ownerDocument.body, '.note-popover')
  },
}

/**
 * A document's comments in its margin, like Google Docs: a card beside each block a thread is about,
 * the open one expanded with its replies, and the add-comment button beside the caret.
 */
export const DocumentComments: Story = {
  args: { board: unused },
  play: async ({ canvasElement, loaded }) => {
    const board = loaded.board as OpenBoard
    const context = { label: 'Text', location: 'Launch checklist', excerpt: 'The free shipping banner is live by Friday at 9:00.' }
    board.replicas.changeContent('c-launch', (doc) => {
      addThread(doc, { document: 'c-launch', block: 'c-launch-b2', quote: 'free shipping' }, context, 'Maya: is Friday 9:00 UTC or store time?')
      addThread(doc, { document: 'c-launch', block: 'c-launch-b5' }, { ...context, label: 'Block', excerpt: 'EU: 60 euros, UK: 50 pounds.' }, 'Priya: UK threshold changed to 40.')
    })
    const header = await element(canvasElement, '[data-node-id="node-c-launch"] .node__header')
    header.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }))
    await element(canvasElement.ownerDocument.body, '.focus-panel .doc-margin [data-slot]')
    window.dispatchEvent(new CustomEvent('morgan-comment-activate', { detail: Object.keys(board.replicas.snapshot().contents.get('c-launch')?.threads ?? {})[0] }))
  },
}

/** The launch checklist in focus with a nested list: Tab and Shift-Tab indent and outdent an item with its children. */
export const NestedList: Story = {
  args: { board: unused },
  play: async ({ canvasElement }) => {
    const header = await element(canvasElement, '[data-node-id="node-c-launch"] .node__header')
    header.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }))
    await element(canvasElement.ownerDocument.body, '.focus-panel .pm-li[data-indent="2"]')
  },
}

/** Presses and releases on a component, as a click with the Pointer tool. */
async function select(canvasElement: HTMLElement, id: string, shift = false) {
  const node = await element(canvasElement, `[data-node-id="${id}"]`)
  const { left, top } = node.getBoundingClientRect()
  const at = { bubbles: true, pointerId: 1, button: 0, clientX: left + 40, clientY: top + 40, shiftKey: shift }
  node.dispatchEvent(new PointerEvent('pointerdown', at))
  node.dispatchEvent(new PointerEvent('pointerup', at))
}

/**
 * The launch checklist selected (#152): its frame and four corner handles on the upper canvas. Drag a
 * corner or an edge to resize (Shift keeps the ratio, Alt resizes from the centre).
 */
export const Selected: Story = {
  args: { board: unused },
  play: async ({ canvasElement }) => select(canvasElement, 'node-c-launch'),
}

/** Selects the checklist and a note together. */
async function selectTwo(canvasElement: HTMLElement) {
  await select(canvasElement, 'node-c-launch')
  const note = canvasElement.querySelector<HTMLElement>('[data-node-id^="node-"]:not([data-node-id="node-c-launch"])')
  if (note?.dataset.nodeId) await select(canvasElement, note.dataset.nodeId, true)
}

/**
 * The checklist and a note selected together (#158): one box around both, with corner handles that
 * scale them together, and the selection chip bottom-left saying "2 items". Drag either to move both.
 */
export const MultiSelection: Story = {
  args: { board: unused },
  play: async ({ canvasElement }) => selectTwo(canvasElement),
}

/** The bottom-right corner of the selected components' box, in client pixels. */
function selectionCorner(canvasElement: HTMLElement) {
  const boxes = [...canvasElement.querySelectorAll<HTMLElement>('[data-node-id][data-selected="true"]')].map((node) => node.getBoundingClientRect())
  return { x: Math.max(...boxes.map((box) => box.right)), y: Math.max(...boxes.map((box) => box.bottom)) }
}

/**
 * Scaling two items from the corner of their box, held mid-drag (#158): both grow and move apart in
 * proportion, connections follow, and nothing is saved until the release.
 */
export const ResizeInProgress: Story = {
  args: { board: unused },
  play: async ({ canvasElement }) => {
    await selectTwo(canvasElement)
    const main = await element(canvasElement, '.board')
    const corner = selectionCorner(canvasElement)
    const at = (dx: number, dy: number) => ({ bubbles: true, pointerId: 2, button: 0, clientX: corner.x + dx, clientY: corner.y + dy })
    main.dispatchEvent(new PointerEvent('pointerdown', at(0, 0)))
    main.dispatchEvent(new PointerEvent('pointermove', at(160, 90)))
  },
}

/**
 * The checklist nudged with the arrow keys (#158): three Shift+→ steps move it 30 board px, and the
 * run undoes as one step with ⌘Z. The chip shows its size.
 */
export const Nudge: Story = {
  args: { board: unused },
  play: async ({ canvasElement }) => {
    await select(canvasElement, 'node-c-launch')
    for (let step = 0; step < 3; step++) window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, bubbles: true }))
  },
}

/**
 * A newer build put a launch teaser video on the board, a kind this build does not know: it shows
 * as a neutral placeholder with the kind's name, with no handles and no menu, and can still be
 * selected and moved (#153).
 */
export const UnknownKind: Story = {
  args: { board: unused },
  loaders: [async () => {
    const board = await sampleBoard()
    const z = stackKey(board.view.getSnapshot().nodes, true)
    board.scene.applyLocal([{
      recordId: 'node-teaser',
      recordType: 'node',
      set: { type: 'node', kind: 'video', content_id: 'v-launch-teaser', x: 1010, y: 120, w: 240, h: 160, mode: 'minimized', z, created_at: Date.now() },
    }])
    return { board }
  }],
  play: async ({ canvasElement }) => {
    const placeholder = await element(canvasElement, '.node--placeholder')
    if (!placeholder.textContent?.includes('video')) throw new Error('the placeholder does not name its kind')
  },
}

const withTerminalNode = async (view?: { x: number; y: number; scale: number }) => {
  const board = await sampleBoard()
  const z = stackKey(board.view.getSnapshot().nodes, true)
  board.scene.applyLocal([{
    recordId: 'node-terminal',
    recordType: 'node',
    set: { type: 'node', kind: 'terminal', content_id: 'terminal-storefront', x: 1010, y: 120, w: 656, h: 424, mode: 'minimized', z, created_at: Date.now() },
  }])
  if (view) rememberLeftView(board.id, view)
  return { board }
}

/** A recorded Claude Code session on a fake core, standing in for the PTY. */
const recordedTerminal = (Story: () => ReactElement) => (
  <TerminalCoreContext.Provider value={fakeTerminalCore(running())}>
    <Story />
  </TerminalCoreContext.Provider>
)

/**
 * Jun's terminal in `~/code/storefront` on the sample board (#182, #184): a live xterm.js view of a
 * recorded Claude Code session. Click the screen to enter it; ⌘Esc (Ctrl+Esc on Linux) leaves. Right-click
 * open canvas for "New terminal", or use the Terminal tool.
 */
export const Terminal: Story = {
  args: { board: unused },
  decorators: [recordedTerminal],
  loaders: [() => withTerminalNode()],
  play: async ({ canvasElement }) => {
    const terminal = await element(canvasElement, '.node--terminal')
    if (!terminal.getAttribute('aria-label')?.includes('Terminal')) throw new Error('the terminal node is not named')
  },
}

/** Zoomed out below 50% (#184): no xterm.js is mounted; the canvas draws the terminal as a card with skeleton lines. */
export const TerminalZoomedOut: Story = {
  args: { board: unused },
  decorators: [recordedTerminal],
  loaders: [() => withTerminalNode({ x: -300, y: 80, scale: 0.3 })],
}
