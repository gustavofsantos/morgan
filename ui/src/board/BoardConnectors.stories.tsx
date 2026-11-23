import type { Meta, StoryObj } from '@storybook/react-vite'
import { sampleBoard } from '../stories/sampleBoard'
import { ARROWHEADS, ROUTINGS } from './connectors/spec'
import { keyBetween } from './fractional'
import type { OpenBoard } from './openBoard'
import { Board } from './Board'
import { rememberLeftView } from './viewport'

const meta = {
  title: 'Board/Connectors',
  component: Board,
  parameters: { docs: { description: { component: 'Connectors v2 (#156): bound to any item at an anchor or free at a point, straight, elbow or curved, with arrowheads per end, a label along the line, and a stroke from the shape palette. Drawn on the canvas; board edits go to the in-memory fake core.' } } },
  render: (args, { loaded }) => <Board {...args} board={loaded.board as OpenBoard} />,
} satisfies Meta<typeof Board>

export default meta
type Story = StoryObj<typeof meta>
const unused = {} as OpenBoard

type Row = { from: string; to: string; fields?: Record<string, unknown> }

/**
 * An empty sample board with one row per connector: a "Checkout" box joined to a "Paid?" decision
 * (the sample shop's payment flow), each row `fields` apart, a row 160 px below the last.
 */
async function boardWith(rows: readonly Row[], fields: (row: Row, index: number) => Record<string, unknown>) {
  const board = await sampleBoard({ includeContent: false })
  let z: string | null = null
  const nextZ = () => {
    z = keyBetween(z, null) ?? 'a0'
    return z
  }
  const patches = rows.flatMap((row, index) => {
    const y = 80 + index * 160
    const from = `from-${index}`
    const to = `to-${index}`
    return [
      { recordId: from, recordType: 'shape', set: { shape: 'rounded', x: 80, y, w: 160, h: 80, z: nextZ(), text: row.from } },
      { recordId: to, recordType: 'shape', set: { shape: 'diamond', x: 520, y: y + (index % 2) * 40 - 20, w: 140, h: 100, z: nextZ(), text: row.to } },
      { recordId: `connector-${index}`, recordType: 'connector', set: { from: { id: from }, to: { id: to }, ...fields(row, index), ...row.fields } },
    ]
  })
  board.scene.applyLocal(patches)
  rememberLeftView(board.id, { x: 0, y: 0, scale: 1 })
  return board
}

/** Each routing, an arrow at the end: straight, elbow (round the two items) and curved. */
export const EachRouting: Story = {
  args: { board: unused },
  loaders: [async () => ({
    board: await boardWith(ROUTINGS.map((routing) => ({ from: 'Checkout', to: routing })), (_, index) => ({
      routing: ROUTINGS[index], arrows: { to: 'arrow' }, from: { id: `from-${index}`, anchor: 'right' }, to: { id: `to-${index}`, anchor: 'left' },
    })),
  })],
}

/** Each arrowhead, at both ends: none, arrow, triangle, dot, diamond. */
export const EachArrowhead: Story = {
  args: { board: unused },
  loaders: [async () => ({
    board: await boardWith(ARROWHEADS.map((head) => ({ from: head, to: 'Paid?' })), (_, index) => ({ arrows: { from: ARROWHEADS[index], to: ARROWHEADS[index] }, style: { stroke_width: 2 } })),
  })],
}

/** Bound ends at each anchor, a relative point, the centre, and free ends at points. */
export const BoundAndFreeEnds: Story = {
  args: { board: unused },
  loaders: [async () => ({
    board: await boardWith([
      { from: 'right → left', to: 'Paid?', fields: { from: { id: 'from-0', anchor: 'right' }, to: { id: 'to-0', anchor: 'left' }, routing: 'elbow' } },
      { from: 'bottom → top', to: 'Paid?', fields: { from: { id: 'from-1', anchor: 'bottom' }, to: { id: 'to-1', anchor: 'top' }, routing: 'elbow' } },
      { from: 'point → centre', to: 'Paid?', fields: { from: { id: 'from-2', anchor: { x: 1, y: 0.2 } }, to: { id: 'to-2', anchor: 'center' } } },
      { from: 'free end', to: 'Paid?', fields: { to: { x: 760, y: 540 }, routing: 'curved', arrows: { to: 'triangle' } } },
      { from: 'Paid?', to: 'free start', fields: { from: { x: 340, y: 740 }, arrows: { from: 'dot', to: 'arrow' } } },
    ], () => ({})),
  })],
}

/** Labels at their place along the line, and strokes from the palette. */
export const LabelsAndStyles: Story = {
  args: { board: unused },
  loaders: [async () => ({
    board: await boardWith([
      { from: 'Cart', to: 'Paid?', fields: { label: 'pay', arrows: { to: 'arrow' } } },
      { from: 'Cart', to: 'Paid?', fields: { label: 'near the start', label_at: 0.2, routing: 'elbow', style: { stroke: 'blue', stroke_width: 2 } } },
      { from: 'Cart', to: 'Paid?', fields: { label: 'refund', routing: 'curved', style: { stroke: 'red', dash: 'dashed', stroke_width: 2 }, arrows: { to: 'triangle' } } },
      { from: 'Cart', to: 'Paid?', fields: { label: 'maybe', style: { stroke: 'purple', dash: 'dotted', stroke_width: 4, opacity: 0.6 } } },
    ], () => ({})),
  })],
}

async function waitFor(root: HTMLElement, selector: string): Promise<HTMLElement> {
  for (let tries = 0; tries < 100; tries++) {
    const found = root.querySelector<HTMLElement>(selector)
    if (found) return found
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`${selector} did not render`)
}

/** A board point as the pointer events the board listens to see it (the view is at 0, 0, 100%). */
async function boardPoint(canvasElement: HTMLElement, x: number, y: number) {
  const board = await waitFor(canvasElement, '.board')
  await waitFor(canvasElement, '.board__canvas')
  await new Promise((resolve) => setTimeout(resolve, 300))
  const rect = board.getBoundingClientRect()
  return { board, clientX: rect.left + x, clientY: rect.top + y }
}

const elbowRow: Row[] = [{ from: 'Checkout', to: 'Paid?', fields: { label: 'pay', routing: 'elbow', arrows: { to: 'arrow' }, from: { id: 'from-0', anchor: 'right' }, to: { id: 'to-0', anchor: 'left' } } }]

/** A connector selected by a click on its line: accent colour, round grips on its ends and its elbow. */
export const Selected: Story = {
  args: { board: unused },
  loaders: [async () => ({ board: await boardWith(elbowRow, () => ({})) })],
  play: async ({ canvasElement }) => {
    const { board, clientX, clientY } = await boardPoint(canvasElement, 300, 120)
    board.dispatchEvent(new MouseEvent('click', { clientX, clientY, bubbles: true }))
  },
}

/** Drawing a connector from Checkout's bottom anchor dot: the draft follows the pointer. */
export const WhileDragging: Story = {
  args: { board: unused },
  loaders: [async () => ({ board: await boardWith(elbowRow, () => ({})) })],
  play: async ({ canvasElement }) => {
    const { board, clientX, clientY } = await boardPoint(canvasElement, 160, 174)
    const pointer = { pointerId: 1, pointerType: 'mouse', bubbles: true, button: 0 }
    board.dispatchEvent(new PointerEvent('pointermove', { ...pointer, clientX, clientY }))
    board.dispatchEvent(new PointerEvent('pointerdown', { ...pointer, clientX, clientY }))
    board.dispatchEvent(new PointerEvent('pointermove', { ...pointer, clientX: clientX + 240, clientY: clientY + 160 }))
  },
}
