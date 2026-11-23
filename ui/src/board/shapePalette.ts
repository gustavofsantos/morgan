// The shape palette and style (#155): the colours a shape's `fill` and `stroke` may name, and the
// style a shape resolves to. Names, not hex values, are what the record stores, so a theme can change
// the colours and nothing on a board moves. The tokens are CSS variables on `.board` (board.css,
// docs/design.md "Shape palette"); the canvas reads them in render/theme.ts. The core checks the same
// sets in `crates/morgan-core/src/shapes.rs`: keep them in step.

export const PALETTE = ['neutral', 'grey', 'blue', 'teal', 'green', 'yellow', 'orange', 'red', 'purple'] as const
export type PaletteName = (typeof PALETTE)[number]
export type PaletteColors = { fill: string; stroke: string }

/** Light values, used when a token is not defined: the same as board.css. */
export const PALETTE_FALLBACK: Record<PaletteName, PaletteColors> = {
  neutral: { fill: '#ffffff', stroke: '#52525b' },
  grey: { fill: '#f1f1ee', stroke: '#a1a1a6' },
  blue: { fill: '#eef2fd', stroke: '#2f5bea' },
  teal: { fill: '#e3f3f0', stroke: '#0f766e' },
  green: { fill: '#e6f4e7', stroke: '#2f7d32' },
  yellow: { fill: '#fff4c2', stroke: '#b8a22e' },
  orange: { fill: '#fdebe0', stroke: '#c2410c' },
  red: { fill: '#fce8e6', stroke: '#b42318' },
  purple: { fill: '#f0eafb', stroke: '#6d3fc7' },
}

export const DASHES = ['solid', 'dashed', 'dotted'] as const
export type Dash = (typeof DASHES)[number]
export const STROKE_WIDTHS = [1, 2, 4, 6] as const
export const MIN_OPACITY = 0.1

/** What a shape is drawn with, every part settled: names for the colours (`none` is an unfilled shape). */
export type ShapeStyle = {
  fill: PaletteName | 'none'
  stroke: PaletteName
  strokeWidth: number
  dash: Dash
  opacity: number
}

export const DEFAULT_STYLE: ShapeStyle = { fill: 'neutral', stroke: 'neutral', strokeWidth: 2, dash: 'solid', opacity: 1 }
/** A sticky is drawn as a post-it unless its style says otherwise. */
const STICKY_STYLE: ShapeStyle = { ...DEFAULT_STYLE, fill: 'yellow', stroke: 'yellow' }

const isPalette = (value: unknown): value is PaletteName => PALETTE.includes(value as PaletteName)
const isDash = (value: unknown): value is Dash => DASHES.includes(value as Dash)
const isWidth = (value: unknown): value is number => STROKE_WIDTHS.includes(value as (typeof STROKE_WIDTHS)[number])

/**
 * The style a shape record draws with. Reading is lenient, as the core's rules are for writers: a
 * value this build does not know (a newer palette name) falls back to the default for that part.
 */
export function resolveStyle(raw: unknown, shape: string): ShapeStyle {
  const base = shape === 'sticky' ? STICKY_STYLE : DEFAULT_STYLE
  if (typeof raw !== 'object' || raw === null) return base
  const { fill, stroke, stroke_width: width, dash, opacity } = raw as Record<string, unknown>
  return {
    fill: fill === 'none' || isPalette(fill) ? fill : base.fill,
    stroke: isPalette(stroke) ? stroke : base.stroke,
    strokeWidth: isWidth(width) ? width : base.strokeWidth,
    dash: isDash(dash) ? dash : base.dash,
    opacity: typeof opacity === 'number' && opacity >= MIN_OPACITY && opacity <= 1 ? opacity : base.opacity,
  }
}

/** The record's `style` object for a style, leaving out what is the default for the shape. */
export function styleFields(style: ShapeStyle, shape: string): Record<string, unknown> {
  const base = resolveStyle(undefined, shape)
  const fields: Record<string, unknown> = {}
  if (style.fill !== base.fill) fields.fill = style.fill
  if (style.stroke !== base.stroke) fields.stroke = style.stroke
  if (style.strokeWidth !== base.strokeWidth) fields.stroke_width = style.strokeWidth
  if (style.dash !== base.dash) fields.dash = style.dash
  if (style.opacity !== base.opacity) fields.opacity = style.opacity
  return fields
}
