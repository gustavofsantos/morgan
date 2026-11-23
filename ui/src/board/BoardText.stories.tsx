import type { Meta, StoryObj } from '@storybook/react-vite'
import { sampleBoard } from '../stories/sampleBoard'
import { keyBetween } from './fractional'
import type { OpenBoard } from './openBoard'
import { Board } from './Board'
import { measuredBox } from './text/textPatches'
import { TEXT_SIZES, type Align, type TextBlock } from './text/blocks'
import { rememberLeftView } from './viewport'

const meta = {
  title: 'Board/Text',
  component: Board,
  parameters: { docs: { description: { component: 'Board text (#157): words anywhere on the board with marks, lists, sizes and alignment, drawn on the canvas and edited in place with ProseMirror. Board edits go to the in-memory fake core.' } } },
  render: (args, { loaded }) => <Board {...args} board={loaded.board as OpenBoard} />,
} satisfies Meta<typeof Board>

export default meta
type Story = StoryObj<typeof meta>
const unused = {} as OpenBoard

type Item = { blocks: TextBlock[]; size?: number; align?: Align; width?: number }

const para = (...runs: TextBlock['runs']): TextBlock => ({ type: 'paragraph', runs })

/** An empty sample board with text items stacked down the page, each measured as the app measures it. */
async function boardWith(items: readonly Item[]) {
  const board = await sampleBoard({ includeContent: false })
  let z: string | null = null
  let y = 80
  const patches = items.map((item, index) => {
    z = keyBetween(z, null) ?? 'a0'
    const size = item.size ?? 16
    const align = item.align ?? 'left'
    const box = measuredBox({ blocks: item.blocks, size, align, wrap: item.width !== undefined, w: item.width ?? 1 })
    const set: Record<string, unknown> = { blocks: item.blocks, x: 80, y, w: box.w, h: box.h, z, size, align }
    if (item.width !== undefined) set.wrap = true
    y += box.h + 40
    return { recordId: `text-${index}`, recordType: 'text', set }
  })
  board.scene.applyLocal(patches)
  rememberLeftView(board.id, { x: 0, y: 0, scale: 1 })
  return board
}

/** Plain text: a heading-sized line over the sample shop's launch note. */
export const Plain: Story = {
  args: { board: unused },
  loaders: [async () => ({
    board: await boardWith([
      { blocks: [para({ text: 'Summer sale launch' })], size: 32 },
      { blocks: [para({ text: 'Banner goes live Friday at 9:00. Priya checks stock for the 12 sale SKUs first.' })], width: 360 },
    ]),
  })],
}

/** Each mark: bold, italic, strikethrough, inline code, a link and a palette colour. */
export const EachMark: Story = {
  args: { board: unused },
  loaders: [async () => ({
    board: await boardWith([
      { blocks: [para({ text: 'Bold', marks: ['bold'] }, { text: ', ' }, { text: 'italic', marks: ['italic'] }, { text: ', ' }, { text: 'struck', marks: ['strike'] }, { text: ' and ' }, { text: 'SALE20', marks: ['code'] })] },
      { blocks: [para({ text: 'See the ' }, { text: 'discount rules', marks: [{ link: 'https://example.com/discount-rules' }] }, { text: ' before Friday.' })] },
      { blocks: [para({ text: '20% off', marks: ['bold', { color: 'red' }] }, { text: ' for members, ' }, { text: 'free shipping', marks: [{ color: 'green' }] }, { text: ' over $60.' })] },
    ]),
  })],
}

/** Bulleted, numbered and check lists, with a paragraph between them. */
export const Lists: Story = {
  args: { board: unused },
  loaders: [async () => ({
    board: await boardWith([{
      blocks: [
        para({ text: 'Launch checklist', marks: ['bold'] }),
        { type: 'check', checked: true, runs: [{ text: 'Banner copy approved' }] },
        { type: 'check', checked: false, runs: [{ text: 'Stock checked for the 12 SKUs' }] },
        para({ text: 'Order of the day:' }),
        { type: 'ordered', runs: [{ text: 'Publish the banner' }] },
        { type: 'ordered', runs: [{ text: 'Send the members email' }] },
        { type: 'ordered', runs: [{ text: 'Watch the orders dashboard' }] },
        { type: 'bullet', runs: [{ text: 'Ask Maya about returns' }] },
        { type: 'bullet', runs: [{ text: 'Call the courier' }] },
      ],
    }]),
  })],
}

/** Each size on the scale the size shortcuts step through. */
export const EachSize: Story = {
  args: { board: unused },
  loaders: [async () => ({ board: await boardWith(TEXT_SIZES.slice(0, 7).map((size) => ({ blocks: [para({ text: `${size} px Summer sale` })], size }))) })],
}

/** Left, centre and right alignment in a set width. */
export const Alignments: Story = {
  args: { board: unused },
  loaders: [async () => ({
    board: await boardWith((['left', 'center', 'right'] as const).map((align) => ({ blocks: [para({ text: `${align}: banner goes live Friday, stock checked first.` })], align, width: 260 }))),
  })],
}

/** Long text wraps at its width; without a width it is one line per paragraph. */
export const LongText: Story = {
  args: { board: unused },
  loaders: [async () => ({
    board: await boardWith([
      { blocks: [para({ text: 'Check stock for the 12 sale SKUs before Friday, and tell Priya if any are short. The banner waits until every promoted SKU is in the warehouse, the members email is scheduled, and the discount rules doc is signed off. Supercalifragilisticexpialidocious-sized words break where they must.' })], width: 320 },
      { blocks: [para({ text: 'No width set: this item is as wide as its longest line.' }), para({ text: 'Short.' })] },
    ]),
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

/** Editing in place: ⌘A selects the text item, Enter opens its editor over it, caret at the end. */
export const Editing: Story = {
  args: { board: unused },
  loaders: [async () => ({ board: await boardWith([{ blocks: [para({ text: 'Summer sale', marks: ['bold'] }, { text: ' starts Friday' })], size: 24 }]) })],
  play: async ({ canvasElement }) => {
    await waitFor(canvasElement, '.board__canvas')
    await new Promise((resolve) => setTimeout(resolve, 300))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', metaKey: true, bubbles: true }))
    await new Promise((resolve) => setTimeout(resolve, 50))
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await waitFor(canvasElement, '.board-text')
  },
}
