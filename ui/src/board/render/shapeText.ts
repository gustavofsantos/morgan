// Text inside a shape (#155): greedy word wrapping to a width, as pure functions of a `measure`
// callback, so the rules are tested without a canvas. The painter caches layouts by text and width.
// Marks (bold, colour, size) arrive with board text (#157); this is one font at one size.

export const SHAPE_FONT = "400 14px 'Inter Variable', Inter, system-ui, sans-serif"
export const SHAPE_LINE_HEIGHT = 20
/** Below this zoom the text is smaller than 5 px: not drawn. */
export const MIN_TEXT_SCALE = 0.35

export type Measure = (text: string) => number

/** Splits a word wider than `width` into pieces that each fit, by character. */
function breakWord(word: string, width: number, measure: Measure): string[] {
  const pieces: string[] = []
  let piece = ''
  for (const char of Array.from(word)) {
    if (piece !== '' && measure(piece + char) > width) {
      pieces.push(piece)
      piece = ''
    }
    piece += char
  }
  return [...pieces, piece]
}

function wrapParagraph(paragraph: string, width: number, measure: Measure): string[] {
  const lines: string[] = []
  let current = ''
  for (const word of paragraph.split(' ')) {
    const candidate = current === '' ? word : `${current} ${word}`
    if (measure(candidate) <= width) {
      current = candidate
      continue
    }
    if (current !== '') lines.push(current)
    const pieces = measure(word) <= width ? [word] : breakWord(word, width, measure)
    lines.push(...pieces.slice(0, -1))
    current = pieces[pieces.length - 1]
  }
  return [...lines, current]
}

/** The lines of `text` in a box `width` wide: a newline always breaks, words wrap, a long word breaks by character. */
export function wrapLines(text: string, width: number, measure: Measure): string[] {
  if (text === '') return []
  return text.split('\n').flatMap((paragraph) => (paragraph === '' ? [''] : wrapParagraph(paragraph, width, measure)))
}

/** Where the first line's centre sits: centred on the box, or from its top when the text is taller than the box. */
export function firstLineY(box: { y: number; h: number }, lineCount: number): number {
  const height = lineCount * SHAPE_LINE_HEIGHT
  return (height >= box.h ? box.y : box.y + (box.h - height) / 2) + SHAPE_LINE_HEIGHT / 2
}
