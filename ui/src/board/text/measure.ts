// Measuring board text (#157): one shared 2D context, widths cached by font and text (a board's words
// repeat), and layouts cached by item. Where there is no canvas (tests, a webview without one) the
// widths are estimated, so layout still runs; the canvas and the editor then may differ slightly.
import { TEXT_FONT_FAMILY, type TextBlock } from './blocks'
import { layoutText, type Measure, type TextLayout, type TextStyle } from './layout'

const MAX_WIDTHS = 20_000
const MAX_LAYOUTS = 2_000
/** Estimates when nothing can measure: an average glyph and Inter's vertical metrics. */
const GLYPH = 0.55
const ASCENT = 0.97
const DESCENT = 0.24

function context(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null
  try {
    return document.createElement('canvas').getContext('2d')
  } catch {
    return null
  }
}

const sizeIn = (font: string) => Number.parseFloat(/(\d+(?:\.\d+)?)px/u.exec(font)?.[1] ?? '16')

/** A measurer on a canvas context, with a width cache; estimates without one. */
export function canvasMeasure(ctx: CanvasRenderingContext2D | null = context()): Measure {
  const widths = new Map<string, number>()
  const metrics = new Map<number, { ascent: number; descent: number }>()
  return {
    width(font, text) {
      const key = `${font}\u0000${text}`
      const known = widths.get(key)
      if (known !== undefined) return known
      let width = text.length * sizeIn(font) * GLYPH
      if (ctx) {
        ctx.font = font
        width = ctx.measureText(text).width
      }
      if (widths.size >= MAX_WIDTHS) widths.clear()
      widths.set(key, width)
      return width
    },
    metrics(size) {
      const known = metrics.get(size)
      if (known) return known
      let found = { ascent: size * ASCENT, descent: size * DESCENT }
      if (ctx) {
        ctx.font = `400 ${size}px ${TEXT_FONT_FAMILY}`
        const m = ctx.measureText('Hg')
        if (m.fontBoundingBoxAscent > 0) found = { ascent: m.fontBoundingBoxAscent, descent: m.fontBoundingBoxDescent }
      }
      metrics.set(size, found)
      return found
    },
  }
}

/** Layouts by blocks object (a record's blocks are replaced on every change) plus size, alignment and width. */
let layouts = new WeakMap<readonly TextBlock[], Map<string, TextLayout>>()
let cached = 0
let shared: Measure | null = null

/** A web font that finishes loading changes every width: measure again from scratch. */
function forget() {
  shared = null
  layouts = new WeakMap()
  cached = 0
}

function measurer(): Measure {
  if (shared) return shared
  if (typeof document !== 'undefined' && 'fonts' in document) document.fonts.addEventListener('loadingdone', forget, { once: true })
  shared = canvasMeasure()
  return shared
}

/** The text's layout at `width` (null: its natural width), cached while its blocks stay the same object. */
export function textLayout(style: TextStyle, width: number | null): TextLayout {
  const key = `${style.size}|${style.align}|${width ?? 'auto'}`
  let byKey = layouts.get(style.blocks)
  const known = byKey?.get(key)
  if (known) return known
  const layout = layoutText(style, width, measurer())
  if (!byKey) {
    byKey = new Map()
    layouts.set(style.blocks, byKey)
  }
  if (cached >= MAX_LAYOUTS) {
    byKey.clear()
    cached = 0
  }
  byKey.set(key, layout)
  cached++
  return layout
}
