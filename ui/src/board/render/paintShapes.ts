// Shapes on the lower canvas (#155): outline, fill, stroke, dash, opacity and centred text, one shape
// at a time (each has its own style). Only shapes in view are drawn, with a gesture's preview applied.
// Shapes sit under the DOM components (which cover them where they overlap); layer order across the
// two families is #162.
import { shapeSpec } from '../shapes'
import type { BoardShape } from '../model'
import type { Dash } from '../shapePalette'
import type { Theme } from './theme'
import { firstLineY, MIN_TEXT_SCALE, SHAPE_FONT, SHAPE_LINE_HEIGHT, wrapLines } from './shapeText'
import type { View } from './visibleNodes'

type Box = { x: number; y: number; w: number; h: number }

export type ShapeFrame = {
  view: View
  theme: Theme
  /** Ids in the viewport (from the spatial index). */
  inView: ReadonlySet<string>
  /** Where a gesture in progress shows an item, if it moves it. */
  preview: (id: string) => Box | undefined
  /** The item whose text is being edited in place: its editor draws the text, not the canvas. */
  editing: string | null
}

const DASHES: Record<Dash, (width: number) => number[]> = {
  solid: () => [],
  dashed: (width) => [width * 4, width * 3],
  dotted: (width) => [width, width * 2],
}

/** Wrapped lines by text and width: measuring is the cost, and a board's texts rarely change. */
const layouts = new Map<string, string[]>()
const MAX_LAYOUTS = 2000

function linesOf(ctx: CanvasRenderingContext2D, text: string, width: number): string[] {
  const key = `${width}\u0000${text}`
  const known = layouts.get(key)
  if (known) return known
  const lines = wrapLines(text, width, (piece) => ctx.measureText(piece).width)
  if (layouts.size >= MAX_LAYOUTS) layouts.clear()
  layouts.set(key, lines)
  return lines
}

function drawText(ctx: CanvasRenderingContext2D, shape: BoardShape, at: { box: Box; theme: Theme }) {
  const area = shapeSpec(shape.shape).textBox(at.box)
  if (area.w <= 0 || area.h <= 0) return
  ctx.font = SHAPE_FONT
  const lines = linesOf(ctx, shape.text, area.w)
  const clipped = lines.length * SHAPE_LINE_HEIGHT > area.h
  if (clipped) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(area.x, area.y, area.w, area.h)
    ctx.clip()
  }
  ctx.fillStyle = at.theme.fg
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  const top = firstLineY(area, lines.length)
  lines.forEach((line, index) => ctx.fillText(line, area.x + area.w / 2, top + index * SHAPE_LINE_HEIGHT))
  if (clipped) ctx.restore()
}

function drawShape(ctx: CanvasRenderingContext2D, shape: BoardShape, frame: ShapeFrame) {
  const box = frame.preview(shape.id) ?? shape
  const { style } = shape
  const { palette } = frame.theme
  const spec = shapeSpec(shape.shape)
  ctx.globalAlpha = style.opacity
  ctx.beginPath()
  spec.trace(ctx, box)
  if (style.fill !== 'none') {
    ctx.fillStyle = palette[style.fill].fill
    ctx.fill()
  }
  ctx.lineWidth = style.strokeWidth
  ctx.lineCap = style.dash === 'dotted' ? 'round' : 'butt'
  ctx.strokeStyle = palette[style.stroke].stroke
  ctx.setLineDash(DASHES[style.dash](style.strokeWidth))
  ctx.stroke()
  if (spec.detail) {
    spec.detail(ctx, box)
    ctx.stroke()
  }
  ctx.setLineDash([])
  if (shape.text !== '' && shape.id !== frame.editing && frame.view.scale >= MIN_TEXT_SCALE) drawText(ctx, shape, { box, theme: frame.theme })
  ctx.globalAlpha = 1
}

/** Draws the shapes in view, in drawing order. The world transform is already set. */
export function drawShapes(ctx: CanvasRenderingContext2D, shapes: readonly BoardShape[], frame: ShapeFrame) {
  for (const shape of shapes) {
    if (frame.inView.has(shape.id) || frame.preview(shape.id)) drawShape(ctx, shape, frame)
  }
}
