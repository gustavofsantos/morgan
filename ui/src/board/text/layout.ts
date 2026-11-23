// Board text layout (#157), as spike #139 measured it: words from the word segmenter, broken greedily
// at the width, whitespace hanging at the line end, a word wider than the line split by grapheme.
// Touching segments stay one word and are measured together, as the browser breaks Latin text only at
// spaces and after hyphens (this fixes the spike's two mismatches, `$60` and `“quotes`, and keeps
// kerning across "9:00"). Every line is
// `size × TEXT_LINE_HEIGHT` tall with the baseline where CSS puts it, so the canvas draws the text
// where the editor's DOM shows it. Pure: fonts are measured through `Measure`.
import type { PaletteName } from '../shapePalette'
import { colorOf, fontOf, isCode, isStrike, linkOf, TEXT_LINE_HEIGHT, type Align, type Run, type TextBlock } from './blocks'

export type Measure = {
  /** The advance width of `text` in a CSS font. */
  width: (font: string, text: string) => number
  /** The font's ascent and descent at a size (the line box's strut). */
  metrics: (size: number) => { ascent: number; descent: number }
}

/** A piece of one run on a line, at its x from the item's left. */
export type Piece = { text: string; x: number; width: number; font: string; color: PaletteName | null; link: boolean; strike: boolean; code: boolean }

export type Marker = { kind: 'bullet' | 'ordered' | 'check'; label: string; checked: boolean }

export type Line = { top: number; baseline: number; pieces: Piece[]; marker: Marker | null }

export type TextLayout = { lines: Line[]; width: number; height: number }

export type TextStyle = { blocks: readonly TextBlock[]; size: number; align: Align }

/** A list's text starts this many sizes in from the item's left. */
export const LIST_INDENT = 1.5

type Bit = { text: string; run: Run; font: string; width: number }
/** A word, a glued run of bits, or the whitespace after one. */
type Word = { bits: Bit[]; width: number; space: boolean }

/** Text may break after a hyphen or dash, and anywhere between CJK characters, as the browser does. */
const BREAK_AFTER = /[-‐–—/]$/u
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

function bitsOf(run: Run, size: number, measure: Measure): Bit[] {
  const font = fontOf(run, size)
  return [...segmenter.segment(run.text.replaceAll('\n', ' '))].map(({ segment }) => ({ text: segment, run, font, width: measure.width(font, segment) }))
}

const isSpace = (bit: Bit) => /^\s+$/u.test(bit.text)

/** Adds a bit to a word; a bit of the same run joins the last one and is measured with it, keeping kerning ("9:00"). */
function attach(word: Word, bit: Bit, measure: Measure) {
  const last = word.bits[word.bits.length - 1]
  if (last.run !== bit.run) {
    word.bits.push(bit)
    word.width += bit.width
    return
  }
  const text = last.text + bit.text
  const width = measure.width(bit.font, text)
  word.width += width - last.width
  word.bits[word.bits.length - 1] = { ...last, text, width }
}

/** Whether a line may break between two touching non-space bits. */
function breaksBetween(before: Bit, after: Bit): boolean {
  return BREAK_AFTER.test(before.text) || CJK.test(before.text) || CJK.test(after.text)
}

/**
 * Groups a block's bits into words and spaces. Touching segments stay one word ("9:00", "$60",
 * “quotes”, "U.S.") unless the line may break between them: spaces, after a hyphen, around CJK.
 */
function wordsOf(bits: readonly Bit[], measure: Measure): Word[] {
  const words: Word[] = []
  for (const bit of bits) {
    const space = isSpace(bit)
    const last = words.at(-1)
    const previous = last?.bits[last.bits.length - 1]
    if (last && previous && !space && !last.space && !breaksBetween(previous, bit)) attach(last, bit, measure)
    else words.push({ bits: [bit], width: bit.width, space })
  }
  return words
}

/** A word too wide for any line, split into pieces that fit, grapheme by grapheme. */
function splitWord(word: Word, avail: number, measure: Measure): Word[] {
  const out: Word[] = []
  let current: Word = { bits: [], width: 0, space: false }
  for (const bit of word.bits) {
    for (const { segment } of graphemes.segment(bit.text)) {
      const width = measure.width(bit.font, segment)
      if (current.width > 0 && current.width + width > avail) {
        out.push(current)
        current = { bits: [], width: 0, space: false }
      }
      current.bits.push({ ...bit, text: segment, width })
      current.width += width
    }
  }
  return current.bits.length > 0 ? [...out, current] : out
}

/** Greedy breaking: a word goes on the line when it fits; whitespace hangs at the line's end. */
function breakRows(words: readonly Word[], avail: number, measure: Measure): Word[][] {
  const rows: Word[][] = [[]]
  let width = 0
  let hanging = 0
  const place = (word: Word) => {
    if (width > 0 && width + hanging + word.width > avail) {
      rows.push([])
      width = 0
      hanging = 0
    }
    rows[rows.length - 1].push(word)
    width += hanging + word.width
    hanging = 0
  }
  for (const word of words) {
    if (word.space) {
      rows[rows.length - 1].push(word)
      hanging += word.width
    } else if (word.width <= avail) {
      place(word)
    } else {
      splitWord(word, avail, measure).forEach(place)
    }
  }
  return rows
}

/** The width of a row without its trailing whitespace. */
function contentWidth(row: readonly Word[]): number {
  let width = 0
  let content = 0
  for (const word of row) {
    width += word.width
    if (!word.space) content = width
  }
  return content
}

/**
 * Places a row's bits. Within one run each piece sits at the measured width of the run's text before
 * it on the line, so kerning across spaces is kept as the browser keeps it (spike #139's drift).
 */
function piecesOf(row: readonly Word[], left: number, measure: Measure): Piece[] {
  const pieces: Piece[] = []
  let x = left
  let start = { run: null as Run | null, x: left, text: '' }
  for (const word of row) {
    for (const bit of word.bits) {
      if (bit.run !== start.run) start = { run: bit.run, x, text: '' }
      const at = start.x + (start.text === '' ? 0 : measure.width(bit.font, start.text))
      if (!word.space) pieces.push({ text: bit.text, x: at, width: bit.width, font: bit.font, color: colorOf(bit.run) ?? null, link: linkOf(bit.run) !== undefined, strike: isStrike(bit.run), code: isCode(bit.run) })
      start.text += bit.text
      x = at + bit.width
    }
  }
  return pieces
}

function markerOf(block: TextBlock, number: number): Marker | null {
  if (block.type === 'paragraph') return null
  const label = block.type === 'ordered' ? `${number}.` : '•'
  return { kind: block.type, label, checked: block.checked === true }
}

type Row = { words: Word[]; indent: number; marker: Marker | null; content: number }

function rowsOf(style: TextStyle, width: number | null, measure: Measure): Row[] {
  const rows: Row[] = []
  let number = 0
  for (const block of style.blocks) {
    number = block.type === 'ordered' ? number + 1 : 0
    const indent = block.type === 'paragraph' ? 0 : style.size * LIST_INDENT
    const avail = width === null ? Infinity : Math.max(1, width - indent)
    const bits = block.runs.flatMap((run) => bitsOf(run, style.size, measure))
    breakRows(wordsOf(bits, measure), avail, measure).forEach((words, index) => {
      rows.push({ words, indent, marker: index === 0 ? markerOf(block, number) : null, content: contentWidth(words) })
    })
  }
  return rows
}

function offset(align: Align, free: number): number {
  if (align === 'center') return free / 2
  return align === 'right' ? free : 0
}

/** Lays the text out at `width` (wrapped there), or at its natural width when `width` is null. */
export function layoutText(style: TextStyle, width: number | null, measure: Measure): TextLayout {
  const rows = rowsOf(style, width, measure)
  const natural = Math.max(1, ...rows.map((row) => row.indent + row.content))
  const boxWidth = width ?? Math.ceil(natural)
  const lineHeight = style.size * TEXT_LINE_HEIGHT
  const { ascent, descent } = measure.metrics(style.size)
  const lead = (lineHeight - (ascent + descent)) / 2 + ascent
  const lines = rows.map((row, index): Line => {
    const top = index * lineHeight
    const left = row.indent + offset(style.align, boxWidth - row.indent - row.content)
    return { top, baseline: top + lead, pieces: piecesOf(row.words, left, measure), marker: row.marker }
  })
  return { lines, width: boxWidth, height: Math.ceil(lines.length * lineHeight) }
}
