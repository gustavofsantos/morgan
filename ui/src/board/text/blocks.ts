// Board text (#157): a text item's rich text, `blocks`, as the core stores it (one JSON field, last
// writer wins, spike #139), and the item's size and alignment. The core checks the same shapes in
// `crates/morgan-core/src/board_text.rs`: add a mark or block type to both. Reading is lenient: a mark
// or block this build does not know is dropped, a run keeps its text.
import { PALETTE, type PaletteName } from '../shapePalette'

export const BLOCK_TYPES = ['paragraph', 'bullet', 'ordered', 'check'] as const
export type BlockType = (typeof BLOCK_TYPES)[number]

export type Mark = 'bold' | 'italic' | 'strike' | 'code' | { link: string } | { color: PaletteName }
export type Run = { text: string; marks?: Mark[] }
export type TextBlock = { type: BlockType; checked?: boolean; runs: Run[] }

export const ALIGNS = ['left', 'center', 'right'] as const
export type Align = (typeof ALIGNS)[number]

/** The font sizes the size shortcuts step through, in world px (docs/design.md, "Board text"). */
export const TEXT_SIZES = [12, 14, 16, 20, 24, 32, 48, 64, 96] as const
export const DEFAULT_TEXT_SIZE = 16
export const MIN_TEXT_SIZE = 6
export const MAX_TEXT_SIZE = 400
/** Line height as a multiple of the size, on the canvas and in the editor alike. */
export const TEXT_LINE_HEIGHT = 1.4

export const TEXT_FONT_FAMILY = "'Inter Variable', Inter, system-ui, sans-serif"
export const CODE_FONT_FAMILY = "'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, monospace"
/** Bold is 600 on the canvas and in the editor: the design's heaviest weight (spike #139). */
export const BOLD_WEIGHT = 600
/** Inline code is set a little smaller than the text around it. */
export const CODE_SCALE = 0.9

const PLAIN_MARKS = ['bold', 'italic', 'strike', 'code'] as const

export const EMPTY_BLOCKS: readonly TextBlock[] = [{ type: 'paragraph', runs: [] }]

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

function markOf(raw: unknown): Mark | undefined {
  if (PLAIN_MARKS.includes(raw as (typeof PLAIN_MARKS)[number])) return raw as Mark
  if (!isObject(raw)) return undefined
  if (typeof raw.link === 'string') return { link: raw.link }
  return PALETTE.includes(raw.color as PaletteName) ? { color: raw.color as PaletteName } : undefined
}

function runOf(raw: unknown): Run | undefined {
  if (!isObject(raw) || typeof raw.text !== 'string') return undefined
  const marks = Array.isArray(raw.marks) ? raw.marks.flatMap((mark) => markOf(mark) ?? []) : []
  return marks.length > 0 ? { text: raw.text, marks } : { text: raw.text }
}

function blockOf(raw: unknown): TextBlock | undefined {
  if (!isObject(raw)) return undefined
  const type = BLOCK_TYPES.includes(raw.type as BlockType) ? (raw.type as BlockType) : 'paragraph'
  const runs = Array.isArray(raw.runs) ? raw.runs.flatMap((run) => runOf(run) ?? []) : []
  return type === 'check' ? { type, checked: raw.checked === true, runs } : { type, runs }
}

/** A record's `blocks`, or one empty paragraph when it has none this build can read. */
export function blocksOf(raw: unknown): TextBlock[] {
  const blocks = Array.isArray(raw) ? raw.flatMap((block) => blockOf(block) ?? []) : []
  return blocks.length > 0 ? blocks : [...EMPTY_BLOCKS]
}

export const sizeOf = (raw: unknown): number =>
  typeof raw === 'number' && raw >= MIN_TEXT_SIZE && raw <= MAX_TEXT_SIZE ? raw : DEFAULT_TEXT_SIZE

export const alignOf = (raw: unknown): Align => (ALIGNS.includes(raw as Align) ? (raw as Align) : 'left')

/** One line per block, as `board.read` and search see it. */
export const plainText = (blocks: readonly TextBlock[]): string => blocks.map((block) => block.runs.map((run) => run.text).join('')).join('\n')

export const isEmpty = (blocks: readonly TextBlock[]): boolean => blocks.every((block) => block.type === 'paragraph' && block.runs.every((run) => run.text === ''))

const hasMark = (run: Run, name: string) => run.marks?.some((mark) => mark === name) === true
export const isBold = (run: Run) => hasMark(run, 'bold')
export const isItalic = (run: Run) => hasMark(run, 'italic')
export const isStrike = (run: Run) => hasMark(run, 'strike')
export const isCode = (run: Run) => hasMark(run, 'code')
export const linkOf = (run: Run): string | undefined => run.marks?.flatMap((mark) => (typeof mark === 'object' && 'link' in mark ? [mark.link] : []))[0]
export const colorOf = (run: Run): PaletteName | undefined => run.marks?.flatMap((mark) => (typeof mark === 'object' && 'color' in mark ? [mark.color] : []))[0]

/** The CSS font of a run at a size: what the canvas draws it with and what the editor's DOM uses. */
export function fontOf(run: Run, size: number): string {
  const style = isItalic(run) ? 'italic ' : ''
  const weight = isBold(run) ? BOLD_WEIGHT : 400
  if (isCode(run)) return `${style}${weight} ${size * CODE_SCALE}px ${CODE_FONT_FAMILY}`
  return `${style}${weight} ${size}px ${TEXT_FONT_FAMILY}`
}

/** The next size up or down the token scale from `size`. */
export function stepSize(size: number, up: boolean): number {
  if (up) return TEXT_SIZES.find((token) => token > size) ?? Math.min(MAX_TEXT_SIZE, size)
  return TEXT_SIZES.findLast((token) => token < size) ?? Math.max(MIN_TEXT_SIZE, size)
}
