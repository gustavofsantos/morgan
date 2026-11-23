import type { Meta, StoryObj } from '@storybook/react-vite'
import { sampleBoard } from '../stories/sampleBoard'
import { keyBetween } from './fractional'
import type { OpenBoard } from './openBoard'
import { Board } from './Board'
import { rememberLeftView } from './viewport'
import { SHAPES } from './shapes'
import { PALETTE } from './shapePalette'

const meta = {
  title: 'Board/Shapes',
  component: Board,
  parameters: { docs: { description: { component: 'Diagram shapes on the board (#155): drawn on the canvas, with their text, under the document and post-it components. Board edits go to the in-memory fake core.' } } },
  render: (args, { loaded }) => <Board {...args} board={loaded.board as OpenBoard} />,
} satisfies Meta<typeof Board>

export default meta
type Story = StoryObj<typeof meta>
const unused = {} as OpenBoard

type Item = { shape: string; text?: string; style?: Record<string, unknown> }

/** An empty sample board with `items` laid out in a grid `columns` wide, in the payment-flow vocabulary of the sample shop. */
async function boardWith(items: readonly Item[], columns = 4) {
  const board = await sampleBoard({ includeContent: false })
  let z: string | null = null
  const patches = items.map((item, index) => {
    z = keyBetween(z, null) ?? 'a0'
    const spec = SHAPES.find((candidate) => candidate.name === item.shape) ?? SHAPES[0]
    const x = 80 + (index % columns) * 260
    const y = 100 + Math.floor(index / columns) * 200
    const set = { shape: item.shape, x, y, w: spec.size.w, h: spec.size.h, z, ...(item.text ? { text: item.text } : {}), ...(item.style ? { style: item.style } : {}) }
    return { recordId: `shape-${index}`, recordType: 'shape', set }
  })
  board.scene.applyLocal(patches)
  rememberLeftView(board.id, { x: 0, y: 0, scale: 1 })
  return board
}

const TEXTS: Record<string, string> = {
  rectangle: 'Cart', rounded: 'Checkout', ellipse: 'Start', diamond: 'Paid?', triangle: 'Warn', parallelogram: 'Order #1042', cylinder: 'Orders database', sticky: 'Call the courier',
}

/** Every shape type with its text: the table in the order the toolbar's picker lists it. */
export const EachShape: Story = {
  args: { board: unused },
  loaders: [async () => ({ board: await boardWith(SHAPES.map((spec) => ({ shape: spec.name, text: TEXTS[spec.name] }))) })],
}

/** The palette: each name as a fill with its own stroke, on rounded rectangles. */
export const Palette: Story = {
  args: { board: unused },
  loaders: [async () => ({ board: await boardWith(PALETTE.map((name) => ({ shape: 'rounded', text: name, style: { fill: name, stroke: name } })), 5) })],
}

/** Style parts: stroke widths, dashes, no fill, and opacity. */
export const Styles: Story = {
  args: { board: unused },
  loaders: [async () => ({
    board: await boardWith([
      { shape: 'rectangle', text: 'width 1', style: { stroke_width: 1 } },
      { shape: 'rectangle', text: 'width 4', style: { stroke_width: 4 } },
      { shape: 'rectangle', text: 'width 6', style: { stroke_width: 6 } },
      { shape: 'rectangle', text: 'no fill', style: { fill: 'none' } },
      { shape: 'rounded', text: 'dashed', style: { dash: 'dashed', stroke: 'blue' } },
      { shape: 'rounded', text: 'dotted', style: { dash: 'dotted', stroke: 'blue', stroke_width: 4 } },
      { shape: 'ellipse', text: '50% opacity', style: { fill: 'red', opacity: 0.5 } },
      { shape: 'diamond', text: 'all together', style: { fill: 'green', stroke: 'teal', stroke_width: 4, dash: 'dashed', opacity: 0.8 } },
    ]),
  })],
}

/** Long text wraps to the shape and is clipped when it is taller than the shape. */
export const LongText: Story = {
  args: { board: unused },
  loaders: [async () => ({
    board: await boardWith([
      { shape: 'rectangle', text: 'Check stock for the 12 sale SKUs before Friday, and tell Priya if any are short.' },
      { shape: 'ellipse', text: 'Check stock for the 12 sale SKUs before Friday, and tell Priya if any are short.' },
      { shape: 'diamond', text: 'Is every promoted SKU in stock at the warehouse, and is the banner live?' },
    ], 3),
  })],
}

/** Selects everything with ⌘A: a board of one shape then has that shape selected. */
async function selectAll(canvasElement: HTMLElement) {
  await waitFor(canvasElement, '.board__canvas')
  await new Promise((resolve) => setTimeout(resolve, 300))
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true }))
}

async function waitFor(root: HTMLElement, selector: string): Promise<HTMLElement> {
  for (let tries = 0; tries < 100; tries++) {
    const found = root.querySelector<HTMLElement>(selector)
    if (found) return found
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error(`${selector} did not render`)
}

/** A diamond selected: its box, four corner handles and its size in the chip. Press Enter to edit its text. */
export const Selected: Story = {
  args: { board: unused },
  loaders: [async () => ({ board: await boardWith([{ shape: 'diamond', text: 'Paid?' }]) })],
  play: async ({ canvasElement }) => {
    await selectAll(canvasElement)
  },
}
